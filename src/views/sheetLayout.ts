/**
 * Mise en page des feuilles A4 : le contenu reste un seul flux (un seul éditeur), et chaque bloc de
 * premier niveau est déplacé (transform) vers la feuille et la colonne où il tombe. Rien n'est écrit
 * dans le document : seule une feuille de style change, d'après la position naturelle des blocs.
 *
 * Un paragraphe, un bloc de code ou un tableau trop long pour la place restante est coupé entre deux
 * lignes : un espace (voir Sheet.tsx) pousse la suite en haut de la feuille suivante.
 */

/** Pixels CSS par millimètre (96 ppp). */
export const MM = 96 / 25.4;
/** Espace entre deux feuilles, en pixels. */
export const SHEET_GAP = 28;
/** Espace entre deux colonnes de texte. */
export const COLUMN_GAP = 8 * MM;
/** Filet et espace au-dessus des notes de bas de page. */
export const FOOTNOTE_SEPARATOR = 16;

export type Margins = { top: number; right: number; bottom: number; left: number };

/** Feuille d'une section : taille, marges (en pixels) et colonnes de texte. */
export type PageSpec = { width: number; height: number; margins: Margins; columns: 1 | 2 };

export const contentHeight = (s: PageSpec) => s.height - s.margins.top - s.margins.bottom;
export const contentWidth = (s: PageSpec) => s.width - s.margins.left - s.margins.right;
export const columnWidth = (s: PageSpec) => (contentWidth(s) - COLUMN_GAP * (s.columns - 1)) / s.columns;

/** Note de bas de page appelée dans un bloc, à la hauteur `offset` (depuis le haut du bloc). */
export type FlowFootnote = { key: string; offset: number; height: number };

/** Bloc de premier niveau à sa position naturelle (sans déplacement ni espace de coupure). */
export type FlowBlock = {
  id: string;
  top: number;
  height: number;
  /** Section du bloc (indice dans les feuilles types). */
  section: number;
  /** Saut de page (la suite part sur une nouvelle feuille) ou de section : ne prend pas de place. */
  kind?: "pageBreak" | "sectionBreak";
  /** Titre : jamais seul en bas d'une feuille. */
  keepWithNext?: boolean;
  /** Commence une nouvelle feuille (Titre 1 avec « nouvelle page avant chaque Titre 1 »). */
  breakBefore?: boolean;
  /** Commence une nouvelle feuille si la feuille en cours est remplie au-delà de cette part (Titre 1 "auto"). */
  autoBreak?: number;
  /** La suite part sur une nouvelle feuille (page de garde). */
  breakAfter?: boolean;
  /** Débuts de ligne (ou de rangée) où le bloc peut être coupé, croissants, relatifs au haut du bloc. */
  lines?: number[];
  /** Coupé en décalant ses rangées (tableau) : la suite du flux n'est pas poussée. */
  splitByTransform?: boolean;
  /** Lignes à garder au moins de chaque côté d'une coupure (bloc de code : 3) ; sinon selon sa longueur. */
  keepLines?: number;
  footnotes?: FlowFootnote[];
};

export type Placement = {
  id: string;
  page: number;
  /** Section du bloc : ses colonnes donnent la largeur et la position. */
  section: number;
  column: number;
  /** Position dans la zone de texte de la feuille. */
  y: number;
  /** Position naturelle du bloc. */
  top: number;
  /** Hauteur des espaces de coupure ajoutés dans les blocs précédents (le bloc est décalé d'autant). */
  spacerAbove: number;
};

/** Espace à ajouter dans un bloc, au début de la ligne `offset` (position naturelle). */
export type Spacer = { id: string; offset: number; height: number; transform?: boolean };

export type SheetPage = {
  spec: number;
  /** Notes de bas de page de la feuille, dans l'ordre. */
  footnotes: string[];
  footnoteHeight: number;
  /** Blocs qui commencent sur cette feuille. */
  blocks: string[];
  /** La feuille commence par la suite d'un bloc coupé. */
  continued: boolean;
};

export type Pagination = {
  pages: SheetPage[];
  placements: Placement[];
  spacers: Spacer[];
  /**
   * Blocs sans débuts de ligne connus qui tombent en bas d'une feuille : leurs lignes permettraient
   * peut-être de les couper (on ne mesure les lignes que de ceux-là).
   */
  wanted: string[];
};

type Unit = {
  members: FlowBlock[];
  top: number;
  height: number;
  section: number;
  kind?: FlowBlock["kind"];
  keepWithNext?: boolean;
  breakBefore?: boolean;
  autoBreak?: number;
  breakAfter?: boolean;
  lines?: number[];
  splitByTransform?: boolean;
  keepLines?: number;
  footnotes: FlowFootnote[];
};

/**
 * Blocs qui se chevauchent verticalement (une image flottante et les paragraphes qui l'entourent) :
 * ils changent de feuille ensemble, comme un seul bloc, et ne sont jamais coupés.
 */
function units(blocks: FlowBlock[]): Unit[] {
  const out: Unit[] = [];
  for (const b of blocks) {
    const last = out[out.length - 1];
    // 1 px de tolérance : arrondis et marges fusionnées. Les sauts (hauteur nulle) restent à part.
    if (
      last &&
      !b.kind &&
      !last.kind &&
      !b.breakBefore &&
      !last.breakAfter &&
      b.section === last.section &&
      b.top < last.top + last.height - 1
    ) {
      last.members.push(b);
      last.height = Math.max(last.height, b.top + b.height - last.top);
      last.lines = undefined;
      last.keepWithNext = false;
      for (const f of b.footnotes ?? []) last.footnotes.push({ ...f, offset: f.offset + b.top - last.top });
    } else
      out.push({
        members: [b],
        top: b.top,
        height: b.kind ? 0 : b.height,
        section: b.section,
        kind: b.kind,
        keepWithNext: b.keepWithNext,
        breakBefore: b.breakBefore,
        autoBreak: b.autoBreak,
        breakAfter: b.breakAfter,
        lines: b.lines?.filter((l) => l > 0.5 && l < b.height - 0.5),
        splitByTransform: b.splitByTransform,
        keepLines: b.keepLines,
        footnotes: [...(b.footnotes ?? [])],
      });
  }
  return out;
}

/** Hauteur des deux premières lignes d'un bloc (ou du bloc entier) : ce qu'un titre doit garder sous lui. */
const firstLines = (u: Unit) => (u.lines && u.lines.length >= 2 ? u.lines[1] : u.height);

/**
 * Répartit les blocs sur les feuilles et les colonnes. Un bloc qui dépasserait passe en haut de la
 * colonne ou de la feuille suivante (sans l'espace qui le précédait), ou y est coupé s'il peut l'être.
 * Un bloc plus haut qu'une feuille entière, qui ne peut pas être coupé, déborde ; la suite reprend après.
 */
export function paginate(blocks: FlowBlock[], specs: PageSpec[]): Pagination {
  const list = units(blocks);
  const pages: SheetPage[] = [];
  const placements: Placement[] = [];
  const spacers: Spacer[] = [];
  const wanted: string[] = [];
  let col = 0;
  let y = 0;
  let used = false;
  let atTop = true;
  let prevBottom = 0;
  let forceBreak = false;
  let spacerTotal = 0;
  /** Section en cours (ses colonnes) ; haut de la zone de colonnes sur la feuille, et bas atteint. */
  let section = list[0]?.section ?? 0;
  let colTop = 0;
  let pageBottom = 0;

  const page = () => pages[pages.length - 1];
  const spec = () => specs[page().spec] ?? specs[0];
  const columns = () => (specs[section] ?? specs[0]).columns;
  const sameSize = (a: PageSpec, b: PageSpec) =>
    a.width === b.width &&
    a.height === b.height &&
    a.margins.top === b.margins.top &&
    a.margins.bottom === b.margins.bottom &&
    a.margins.left === b.margins.left &&
    a.margins.right === b.margins.right;
  const avail = (extra = 0) => {
    const notes = page().footnoteHeight + extra;
    return contentHeight(spec()) - (notes > 0 ? notes + FOOTNOTE_SEPARATOR : 0);
  };
  const newPage = (section: number, continued = false) => {
    pages.push({ spec: section, footnotes: [], footnoteHeight: 0, blocks: [], continued });
    col = 0;
    y = 0;
    colTop = 0;
    pageBottom = 0;
    used = continued;
    atTop = true;
  };
  const nextColumn = () => {
    if (col + 1 < columns()) {
      col++;
      y = colTop;
      atTop = true;
    } else newPage(section);
  };
  const addNotes = (notes: FlowFootnote[]) => {
    for (const n of notes) {
      page().footnotes.push(n.key);
      page().footnoteHeight += n.height;
    }
  };
  const notesHeight = (notes: FlowFootnote[]) => notes.reduce((sum, n) => sum + n.height, 0);
  const place = (u: Unit, at: number) => {
    for (const m of u.members)
      placements.push({
        id: m.id,
        page: pages.length - 1,
        section: u.section,
        column: col,
        y: at + m.top - u.top,
        top: m.top,
        spacerAbove: spacerTotal,
      });
    page().blocks.push(u.members[0].id);
  };

  newPage(list[0]?.section ?? 0);
  for (let i = 0; i < list.length; i++) {
    const u = list[i];
    if (u.section !== section) {
      const from = specs[section] ?? specs[0];
      const to = specs[u.section] ?? specs[0];
      section = u.section;
      if (!used) page().spec = u.section;
      else if (sameSize(from, to)) {
        // Même format : seules les colonnes changent, la suite reste sur la feuille, sous ce qui précède.
        colTop = Math.max(pageBottom, y) + Math.max(0, u.top - prevBottom);
        y = colTop;
        col = 0;
        // (pas d'écart ajouté, mais le bloc peut encore passer à la colonne ou la feuille suivante)
        prevBottom = u.top;
      } else newPage(u.section);
    }
    if ((forceBreak || u.breakBefore) && used) newPage(section);
    else if (u.autoBreak && used && y > u.autoBreak * contentHeight(spec())) newPage(section);
    forceBreak = false;

    const gap = atTop ? 0 : Math.max(0, u.top - prevBottom);
    let at = y + gap;

    // Sauts : à la suite du contenu, sans hauteur.
    if (u.kind) {
      place(u, at);
      // En haut d'une feuille encore vide (saut de section au tout début) : la suite vient dessous.
      if (!used) {
        y = at + u.members[0].height;
        prevBottom = u.top + u.members[0].height;
      }
      if (u.kind === "pageBreak") forceBreak = true;
      continue;
    }

    const splittable = !!u.lines?.length && u.members.length === 1 && columns() === 1;
    // Un titre emmène avec lui le début de ce qui le suit.
    const next = list[i + 1];
    const keep =
      u.keepWithNext && next && !next.kind && !next.breakBefore && next.section === u.section
        ? Math.max(0, next.top - (u.top + u.height)) + firstLines(next)
        : 0;
    const allNotes = notesHeight(u.footnotes);

    if (at + u.height + keep > avail(allNotes) && !u.lines && u.members.length === 1)
      wanted.push(u.members[0].id);
    if (!atTop && at + u.height + keep > avail(allNotes)) {
      // Coupé ici s'il le peut (au moins une ligne tient), sinon tout entier plus loin.
      if (!(splittable && !keep && splitPoint(u, 0, at) !== null)) {
        nextColumn();
        at = y;
      }
    }

    place(u, at);
    used = true;
    atTop = false;
    prevBottom = u.top + u.height;
    if (u.breakAfter) forceBreak = true;
    let from = 0;
    for (;;) {
      const rest = u.height - from;
      const notesAfter = u.footnotes.filter((n) => n.offset >= from);
      if (at + rest <= avail(notesHeight(notesAfter)) || !splittable) {
        addNotes(notesAfter);
        y = at + rest;
        pageBottom = Math.max(pageBottom, y);
        break;
      }
      const cut = splitPoint(u, from, at);
      if (cut === null) {
        // Rien ne tient (feuille déjà entamée par la note…) : le reste déborde.
        addNotes(notesAfter);
        y = at + rest;
        pageBottom = Math.max(pageBottom, y);
        break;
      }
      addNotes(u.footnotes.filter((n) => n.offset >= from && n.offset < cut));
      // Espace qui amène la ligne coupée en haut de la feuille suivante (feuilles les unes sous les autres).
      const height = spec().height + SHEET_GAP - (at + cut - from);
      if (u.splitByTransform) spacers.push({ id: u.members[0].id, offset: cut, height, transform: true });
      else {
        spacers.push({ id: u.members[0].id, offset: cut, height });
        spacerTotal += height;
      }
      newPage(section, true);
      at = 0;
      from = cut;
    }
    // Bloc trop haut, non coupé : la suite reprend sur la feuille où il se termine.
    while (y > contentHeight(spec()) + 0.5 && columns() === 1) {
      const rest = y - contentHeight(spec()) - (spec().margins.bottom + SHEET_GAP + spec().margins.top);
      newPage(section, true);
      y = Math.max(0, rest);
      pageBottom = y;
      atTop = y === 0;
    }
  }
  return { pages, placements, spacers, wanted };

  /**
   * Dernier début de ligne où couper le bloc (depuis `from`, posé en `at`) pour que le morceau tienne,
   * avec au moins deux lignes de chaque côté pour un paragraphe de quatre lignes ou plus (ou
   * `keepLines`, pour un bloc de code).
   */
  function splitPoint(u: Unit, from: number, at: number): number | null {
    const lines = u.lines ?? [];
    const total = lines.length + 1;
    const keepLines = u.keepLines ?? (total >= 4 ? 2 : 1);
    const inRange = lines.filter((l) => l > from + 0.5);
    for (let j = inRange.length - 1; j >= 0; j--) {
      const cut = inRange[j];
      const before = j + 1;
      const after = inRange.length - j;
      if (before < keepLines || after < keepLines) continue;
      const notes = notesHeight(u.footnotes.filter((n) => n.offset >= from && n.offset < cut));
      if (at + cut - from <= avail(notes)) return cut;
    }
    return null;
  }
}

/** Position des feuilles à l'écran : les unes sous les autres, ou par rangées de deux. */
export function arrange(pages: SheetPage[], specs: PageSpec[], displayColumns: 1 | 2) {
  const origins: { x: number; y: number }[] = [];
  let y = 0;
  let width = 0;
  for (let row = 0; row * displayColumns < pages.length; row++) {
    const inRow = pages.slice(row * displayColumns, (row + 1) * displayColumns);
    let x = 0;
    let rowHeight = 0;
    for (const p of inRow) {
      const s = specs[p.spec] ?? specs[0];
      origins.push({ x, y });
      x += s.width + SHEET_GAP;
      rowHeight = Math.max(rowHeight, s.height);
    }
    width = Math.max(width, x - SHEET_GAP);
    y += rowHeight + SHEET_GAP;
  }
  return { origins, width, height: Math.max(0, y - SHEET_GAP) };
}

/** Feuille de style : un identifiant de bloc filtré, rien d'autre ne peut s'y glisser. */
export const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, "");

export type BlockStyle = { id: string; dx?: number; dy?: number; width?: number };

export function blockCss(scope: string, styles: BlockStyle[]): string {
  return styles
    .map((s) => {
      const id = safeId(s.id);
      const rules: string[] = [];
      if ((s.dx && Math.abs(s.dx) > 0.5) || (s.dy && Math.abs(s.dy) > 0.5))
        rules.push(`transform: translate(${Math.round(s.dx ?? 0)}px, ${Math.round(s.dy ?? 0)}px)`);
      if (s.width) rules.push(`width: ${Math.round(s.width)}px`);
      return id && rules.length ? `${scope} .bn-block-outer[data-id="${id}"] { ${rules.join("; ")}; }` : "";
    })
    .filter(Boolean)
    .join("\n");
}

/**
 * Début du mot qui contient `offset` : une coupure entre deux feuilles ne tombe jamais au milieu d'un
 * mot. Une ligne peut commencer au milieu d'un mot coupé par la césure automatique (texte justifié),
 * mais à la coupure de feuille le trait d'union disparaîtrait : le mot passe donc entier sur la feuille
 * suivante. Un mot plus long qu'une ligne (adresse, chemin…) peut, lui, être coupé.
 */
export function wordStart(text: string, offset: number, longest = 40) {
  let start = offset;
  while (start > 0 && !/[\s\u200b\-\u2010\u2013\u2014]/.test(text[start - 1])) {
    if (offset - start >= longest) return offset;
    start--;
  }
  return start;
}
