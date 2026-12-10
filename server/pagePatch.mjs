/**
 * Modifications d'une page par les outils MCP sans la reconstruire : le texte Markdown d'une page
 * (read_page) est la suite de ses blocs de premier niveau, séparés par une ligne vide. Un nouveau
 * texte (update_page, edit_page) est comparé à ces blocs : ceux dont le texte se retrouve tel quel, à
 * sa place, sont gardés (avec ce que le Markdown ne montre pas : dessins, largeurs, identifiants…),
 * et seules les parties qui changent sont remplacées. L'application applique ces opérations à son
 * document (voir src/data/pagePatch.ts).
 */

/**
 * Découpe un texte Markdown en unités séparées par une ligne vide, sans couper un bloc de code
 * (```), un commentaire sur plusieurs lignes (page de garde) ni un tableau.
 */
export function splitUnits(text) {
  const units = [];
  let current = [];
  let fence = null;
  let comment = false;
  const flush = () => {
    if (current.length) units.push(current.join("\n"));
    current = [];
  };
  for (const line of String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")) {
    if (fence) {
      current.push(line);
      if (line.trimStart().startsWith(fence)) fence = null;
      continue;
    }
    if (comment) {
      current.push(line);
      if (line.includes("-->")) comment = false;
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const open = /^\s*(```+|~~~+)/.exec(line);
    if (open) fence = open[1];
    else if (line.includes("<!--") && !line.slice(line.lastIndexOf("<!--")).includes("-->")) comment = true;
    current.push(line.replace(/\s+$/, ""));
  }
  flush();
  return units;
}

/**
 * Texte d'une page à partir de ses blocs : séparés par une ligne vide, sauf après un bloc collé au
 * suivant (`glue` : commentaire écrit juste au-dessus d'une ligne, sans ligne vide).
 */
export function joinChunks(chunks) {
  return chunks.map((c, i) => (i && chunks[i - 1].glue ? "\n" : i ? "\n\n" : "") + c.text).join("");
}

/** Plus longue sous-suite commune de deux listes de textes : paires d'indices, dans l'ordre. */
function commonPairs(a, b) {
  // Début et fin identiques d'abord : la comparaison complète ne porte que sur ce qui change.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const pairs = [];
  for (let i = 0; i < start; i++) pairs.push([i, i]);
  const n = a.length - start - end;
  const m = b.length - start - end;
  if (n > 0 && m > 0 && n * m <= 16_000_000) {
    const w = m + 1;
    const table = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        table[i * w + j] =
          a[start + i] === b[start + j]
            ? table[(i + 1) * w + j + 1] + 1
            : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (a[start + i] === b[start + j]) {
        pairs.push([start + i, start + j]);
        i++;
        j++;
      } else if (table[(i + 1) * w + j] >= table[i * w + j + 1]) i++;
      else j++;
    }
  }
  for (let k = end; k > 0; k--) pairs.push([a.length - k, b.length - k]);
  return pairs;
}

/**
 * Opérations qui font passer une page de ses blocs (`chunks` : [{ id, text }], dans l'ordre) au
 * nouveau texte : [{ remove: [ids], after: id | null, markdown }]. Chaque opération retire des blocs
 * et met à leur place (ou après le bloc `after`, gardé, null : au début) les blocs du Markdown.
 * Liste vide : rien ne change.
 */
export function planPatch(chunks, newText) {
  // Unités des blocs ; un bloc collé au suivant (`glue`, voir joinChunks) partage avec lui l'unité
  // qui les joint, comme dans le texte.
  const oldUnits = [];
  const owners = [];
  chunks.forEach((chunk, c) => {
    splitUnits(chunk.text).forEach((unit, k) => {
      if (k === 0 && c > 0 && chunks[c - 1].glue && owners.at(-1)?.includes(c - 1)) {
        oldUnits[oldUnits.length - 1] += `\n${unit}`;
        owners.at(-1).push(c);
      } else {
        oldUnits.push(unit);
        owners.push([c]);
      }
    });
  });
  const newUnits = splitUnits(newText);
  const matchOf = new Map(commonPairs(oldUnits, newUnits));

  // Bloc gardé : toutes ses unités retrouvées, à la suite, dans le nouveau texte.
  let kept = [];
  chunks.forEach((chunk, c) => {
    const mapped = [];
    owners.forEach((list, k) => list.includes(c) && mapped.push(matchOf.get(k)));
    if (mapped.length && mapped.every((j, k) => j !== undefined && j === mapped[0] + k))
      kept.push({ index: c, from: mapped[0], to: mapped[mapped.length - 1] + 1 });
  });
  // Des blocs qui partagent une unité sont gardés ensemble, ou remplacés ensemble.
  for (let again = true; again; ) {
    again = false;
    const isKept = new Set(kept.map((k) => k.index));
    for (const list of owners)
      if (list.length > 1 && list.some((c) => isKept.has(c)) && list.some((c) => !isKept.has(c))) {
        kept = kept.filter((k) => !list.includes(k.index));
        again = true;
        break;
      }
  }

  const ops = [];
  let previous = null;
  let chunkCursor = 0;
  let unitCursor = 0;
  for (const k of [...kept, null]) {
    const chunkEnd = k ? k.index : chunks.length;
    const unitEnd = k ? k.from : newUnits.length;
    const removed = chunks.slice(chunkCursor, chunkEnd);
    const added = newUnits.slice(unitCursor, unitEnd);
    if (
      removed.length > 1 &&
      removed.length === added.length &&
      removed.every((c) => splitUnits(c.text).length === 1)
    ) {
      // Autant de blocs que de morceaux : chacun remplacé à sa place, plutôt que tous ensemble.
      removed.forEach((c, i) =>
        ops.push({ remove: [c.id], after: i ? removed[i - 1].id : previous, markdown: added[i] }),
      );
    } else if (removed.length || added.length)
      ops.push({ remove: removed.map((c) => c.id), after: previous, markdown: added.join("\n\n") });
    if (k) {
      previous = chunks[k.index].id;
      chunkCursor = k.index + 1;
      unitCursor = k.to;
    }
  }
  return ops;
}

/**
 * Bilan d'une modification, bloc par bloc (titres, paragraphes, éléments de liste, images…, les
 * sous-blocs compris) : `kept` blocs inchangés, `replaced` blocs dont le texte ou le type a changé
 * (un titre « #### X » devenu « **X** » compte), `added` et `removed` blocs ajoutés et supprimés.
 * Entre deux blocs gardés, les blocs retirés et ajoutés s'appairent dans l'ordre : autant de
 * remplacements que le plus petit des deux nombres, le reste en ajouts ou suppressions.
 */
export function blockChanges(oldText, newText) {
  const a = splitUnits(oldText);
  const b = splitUnits(newText);
  const pairs = commonPairs(a, b);
  const counts = { kept: pairs.length, replaced: 0, added: 0, removed: 0 };
  let i = -1;
  let j = -1;
  for (const [pi, pj] of [...pairs, [a.length, b.length]]) {
    const gone = pi - i - 1;
    const come = pj - j - 1;
    counts.replaced += Math.min(gone, come);
    counts.removed += Math.max(0, gone - come);
    counts.added += Math.max(0, come - gone);
    i = pi;
    j = pj;
  }
  return counts;
}

/** Nombre d'occurrences de `needle` dans `text` (sans chevauchement). */
function occurrences(text, needle) {
  let count = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) count++;
  return count;
}

/**
 * Applique des remplacements (outil edit_page) l'un après l'autre : chaque `old_text` doit se trouver
 * exactement une fois dans le texte tel qu'il est à ce moment. Lève une erreur (message pour l'IA)
 * qui désigne le premier remplacement impossible ; rien n'est alors appliqué.
 */
export function applyTextEdits(text, edits) {
  if (!Array.isArray(edits) || edits.length === 0)
    throw new Error("edits doit être une liste non vide de { old_text, new_text }");
  let out = text;
  edits.forEach((edit, i) => {
    const n = i + 1;
    const oldText = edit?.old_text;
    const newText = edit?.new_text;
    if (typeof oldText !== "string" || oldText === "")
      throw new Error(`edit ${n} : old_text doit être un texte non vide`);
    if (typeof newText !== "string") throw new Error(`edit ${n} : new_text doit être un texte (vide pour supprimer)`);
    const count = occurrences(out, oldText);
    if (count === 0)
      throw new Error(
        `edit ${n} : old_text est introuvable dans la page${i > 0 ? " (après les edits précédents)" : ""}. Recopie-le exactement depuis read_page.`,
      );
    if (count > 1)
      throw new Error(`edit ${n} : old_text apparaît ${count} fois ; ajoute du texte autour pour qu'il soit unique`);
    const at = out.indexOf(oldText);
    out = out.slice(0, at) + newText + out.slice(at + oldText.length);
  });
  return out;
}
