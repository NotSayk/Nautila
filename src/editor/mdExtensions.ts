/**
 * Extensions Markdown de mise en page, écrites en commentaires HTML (invisibles dans les autres
 * outils, qui les ignorent proprement) et reconnues à l'import d'un Markdown (pages créées ou
 * modifiées par une IA, voir server/index.mjs) :
 *
 *   <!-- saut de page -->                         nouvelle feuille (aussi \newpage)
 *   <!-- page de garde                            page de garde centrée, sans numéro
 *   titre: …  sous-titre: …  auteurs: …  établissement: …  date: …  logo: https://…  mention: …
 *   -->
 *   <!-- align: centre -->                        aligne le bloc suivant (gauche, centre, droite, justifié)
 *   <!-- align: centre --> … <!-- /align -->      aligne tous les blocs entre les deux
 *   <!-- espace: 2cm -->                          espace vertical (mm, cm, pt, px, in)
 *   <!-- image: largeur 60%, centre -->           largeur et alignement de l'image suivante
 *   <!-- sommaire -->                             sommaire (aussi [sommaire], [toc])
 *   <!-- table des figures -->                    liste des images légendées
 *   <!-- nouvelle section : paysage, 2 colonnes --> saut de section
 *
 * Les mots-clés existent en français et en anglais. Ce qui n'est pas reconnu reste du Markdown.
 */

export type Align = "left" | "center" | "right" | "justify";

/** Bloc produit directement par une extension. */
export type ExtBlock =
  | { type: "pageBreak" }
  | { type: "toc" }
  | { type: "figures" }
  | { type: "spacer"; props: { height: number } }
  | { type: "sectionBreak"; props: { orientation: "" | "portrait" | "landscape"; columns: 1 | 2 } }
  | { type: "coverPage"; props: Record<string, string> };

/** Réglages d'un bloc à venir. */
export type BlockAttrs = { align?: Align; width?: { value: number; unit: "%" | "mm" | "px" } };

export type Piece =
  | { kind: "md"; text: string }
  | { kind: "block"; block: ExtBlock }
  /** `range` : jusqu'au repère de fin ; sinon le bloc suivant seulement. */
  | { kind: "attrs"; attrs: BlockAttrs; range: boolean }
  | { kind: "end" };

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

const ALIGNS: Record<string, Align> = {
  left: "left",
  gauche: "left",
  center: "center",
  centre: "center",
  centrer: "center",
  centered: "center",
  right: "right",
  droite: "right",
  justify: "justify",
  justified: "justify",
  justifie: "justify",
  justifier: "justify",
};

/** Longueur en millimètres (« 2cm », « 24 pt », « 30 ») ; null si illisible. */
export function toMm(text: string): number | null {
  const m = /^(\d+(?:[.,]\d+)?)\s*(mm|cm|pt|px|in|em|lignes?|lines?)?$/.exec(fold(text));
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  const unit = m[2] ?? "mm";
  const factor =
    unit === "cm"
      ? 10
      : unit === "pt"
        ? 25.4 / 72
        : unit === "px"
          ? 25.4 / 96
          : unit === "in"
            ? 25.4
            : unit === "mm"
              ? 1
              : 6;
  return Math.round(n * factor * 10) / 10;
}

/** Champs de la page de garde (clé du bloc) selon le mot-clé écrit. */
const COVER_KEYS: Record<string, string> = {
  titre: "title",
  title: "title",
  "sous-titre": "subtitle",
  soustitre: "subtitle",
  subtitle: "subtitle",
  auteur: "authors",
  auteurs: "authors",
  author: "authors",
  authors: "authors",
  par: "authors",
  etablissement: "institution",
  institution: "institution",
  ecole: "institution",
  universite: "institution",
  university: "institution",
  school: "institution",
  date: "date",
  logo: "logo",
  mention: "note",
  note: "note",
  type: "note",
  texte: "note",
  text: "note",
};

function parseCover(body: string): ExtBlock {
  const props: Record<string, string> = {};
  for (const raw of body.split("\n")) {
    const m = /^\s*([^:]+?)\s*:\s*(.*)$/.exec(raw);
    if (!m) continue;
    const key = COVER_KEYS[fold(m[1])];
    const value = m[2].trim();
    if (!key || !value) continue;
    // Plusieurs lignes « auteur: » : un auteur par ligne.
    props[key] = props[key] && key === "authors" ? `${props[key]}\n${value}` : value;
  }
  return { type: "coverPage", props };
}

function parseImageAttrs(text: string): BlockAttrs {
  const attrs: BlockAttrs = {};
  for (const raw of fold(text).split(/[,;\s]+/)) {
    const token = raw.replace(/^(largeur|width|taille|size|align|alignement)=?/, "");
    if (!token) continue;
    if (ALIGNS[token]) attrs.align = ALIGNS[token];
    const pct = /^(\d+(?:\.\d+)?)%$/.exec(token);
    if (pct) attrs.width = { value: Math.min(100, Math.max(5, Number(pct[1]))), unit: "%" };
    else if (/^\d/.test(token)) {
      const px = /^(\d+(?:\.\d+)?)px$/.exec(token);
      if (px) attrs.width = { value: Number(px[1]), unit: "px" };
      else {
        const mm = toMm(token);
        if (mm) attrs.width = { value: mm, unit: "mm" };
      }
    }
  }
  return attrs;
}

/** Commentaire d'une seule ligne reconnu : ce qu'il devient ; null s'il n'est pas une extension. */
function directive(inner: string, hasEnd: () => boolean): Piece | null {
  const text = fold(inner);
  if (/^(saut de page|page ?break|new ?page)$/.test(text)) return { kind: "block", block: { type: "pageBreak" } };
  if (/^(sommaire|table des matieres|toc|table of contents)$/.test(text))
    return { kind: "block", block: { type: "toc" } };
  if (/^(table des figures|liste des figures|figures|list of figures)$/.test(text))
    return { kind: "block", block: { type: "figures" } };
  if (/^\/\s*(align|aligner|alignement)$|^fin (align|alignement)$|^end ?align$/.test(text)) return { kind: "end" };
  let m = /^(?:align|aligner|alignement|alignment)\s*[:=]?\s*(\S+)$/.exec(text);
  if (m && ALIGNS[m[1]]) return { kind: "attrs", attrs: { align: ALIGNS[m[1]] }, range: hasEnd() };
  m = /^(?:espace|space|vspace|espacement)\s*[:=]?\s*(.+)$/.exec(text);
  if (m) {
    const mm = toMm(m[1]);
    return mm ? { kind: "block", block: { type: "spacer", props: { height: Math.min(250, Math.max(1, mm)) } } } : null;
  }
  m = /^(?:image|img|figure)\s*[:=]\s*(.+)$/.exec(text);
  if (m) return { kind: "attrs", attrs: parseImageAttrs(m[1]), range: false };
  m = /^(?:nouvelle section|new section|section)\s*:?\s*(.*)$/.exec(text);
  if (m) {
    const orientation = /paysage|landscape/.test(m[1]) ? "landscape" : /portrait/.test(m[1]) ? "portrait" : "";
    const columns = /\b2\b|deux|two/.test(m[1]) ? 2 : 1;
    return { kind: "block", block: { type: "sectionBreak", props: { orientation, columns } } };
  }
  return null;
}

const LATEX_BREAK = /^\s*\\(?:newpage|pagebreak|clearpage)\s*$/;
const TOC_LINE = /^\s*\[(?:sommaire|toc|table des matières|\[_toc_\])\]\s*$/i;
const COVER_START = /^\s*<!--\s*(page de garde|cover ?page|title ?page|cover)(?=\s|:|-->|$)\s*:?\s*(.*)$/i;

/**
 * Découpe un Markdown en morceaux : texte Markdown ordinaire, blocs des extensions et réglages du
 * bloc suivant. Les blocs de code sont laissés tels quels.
 */
export function splitExtensions(markdown: string): Piece[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const pieces: Piece[] = [];
  let buffer: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    if (buffer.some((l) => l.trim())) pieces.push({ kind: "md", text: buffer.join("\n") });
    buffer = [];
  };
  // Repère de fin d'alignement plus loin (hors code) : l'alignement vaut pour tout ce qui précède.
  const endAt = (from: number) => {
    let inFence: string | null = null;
    for (let j = from; j < lines.length; j++) {
      const mark = /^\s*(`{3,}|~{3,})/.exec(lines[j])?.[1];
      if (mark && (!inFence || mark.startsWith(inFence))) inFence = inFence ? null : mark;
      if (inFence) continue;
      const c = /^\s*<!--(.*?)-->\s*$/.exec(lines[j]);
      if (!c) continue;
      const d = fold(c[1]);
      if (/^\/\s*(align|aligner|alignement)$|^fin (align|alignement)$|^end ?align$/.test(d)) return true;
      if (/^(align|aligner|alignement|alignment)\b/.test(d)) return false;
    }
    return false;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && (!fence || mark.startsWith(fence))) fence = fence ? null : mark;
    if (fence || mark) {
      buffer.push(line);
      continue;
    }
    const cover = COVER_START.exec(line);
    if (cover) {
      // Commentaire sur plusieurs lignes, jusqu'à « --> ».
      let body = cover[2];
      let j = i;
      while (!body.includes("-->") && j + 1 < lines.length) body += `\n${lines[++j]}`;
      if (body.includes("-->")) {
        flush();
        pieces.push({ kind: "block", block: parseCover(body.slice(0, body.indexOf("-->"))) });
        i = j;
        continue;
      }
    }
    if (LATEX_BREAK.test(line)) {
      flush();
      pieces.push({ kind: "block", block: { type: "pageBreak" } });
      continue;
    }
    if (TOC_LINE.test(line)) {
      flush();
      pieces.push({ kind: "block", block: { type: "toc" } });
      continue;
    }
    const comment = /^\s*<!--(.*?)-->\s*$/.exec(line);
    const piece = comment ? directive(comment[1], () => endAt(i + 1)) : null;
    if (piece) {
      flush();
      pieces.push(piece);
      continue;
    }
    buffer.push(line);
  }
  flush();
  return pieces;
}

/** Bloc partiel de BlockNote (seuls les champs utiles ici). */
export type LooseBlock = { type: string; props?: Record<string, unknown>; content?: unknown; children?: LooseBlock[] };

/** Blocs qui portent un alignement de texte. */
const ALIGNABLE = new Set([
  "paragraph",
  "heading",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "quote",
  "image",
  "toggleListItem",
]);

/** Applique des réglages à un bloc (et rien s'il ne les porte pas). */
function applyAttrs(block: LooseBlock, attrs: BlockAttrs, contentWidth: number) {
  const props = { ...(block.props ?? {}) };
  if (attrs.align && ALIGNABLE.has(block.type))
    props.textAlignment = block.type === "image" && attrs.align === "justify" ? "center" : attrs.align;
  if (attrs.width && block.type === "image") {
    const w = attrs.width;
    const px = w.unit === "%" ? (contentWidth * w.value) / 100 : w.unit === "mm" ? (w.value * 96) / 25.4 : w.value;
    props.previewWidth = Math.max(16, Math.min(Math.round(contentWidth), Math.round(px)));
  }
  block.props = props;
}

/** Image seule dans un paragraphe : son texte alternatif (ou son titre) devient la légende. */
function captionFromAlt(block: LooseBlock) {
  if (block.type !== "image") return;
  const props = block.props ?? {};
  if (
    !props.caption &&
    typeof props.name === "string" &&
    props.name &&
    !/\.(png|jpe?g|gif|webp|svg)$/i.test(props.name)
  )
    block.props = { ...props, caption: props.name };
}

/**
 * Blocs d'un Markdown avec ses extensions. `parse` lit le Markdown ordinaire (celui de BlockNote) ;
 * `contentWidth` (px) sert aux largeurs d'image en pourcentage.
 */
export function blocksWithExtensions(
  markdown: string,
  parse: (md: string) => LooseBlock[],
  contentWidth = 673,
): LooseBlock[] {
  const out: LooseBlock[] = [];
  let next: BlockAttrs | null = null;
  let range: BlockAttrs | null = null;
  const add = (blocks: LooseBlock[]) => {
    for (const b of blocks) {
      captionFromAlt(b);
      if (range) applyAttrs(b, range, contentWidth);
      if (next) {
        applyAttrs(b, next, contentWidth);
        next = null;
      }
      out.push(b);
    }
  };
  for (const piece of splitExtensions(markdown)) {
    if (piece.kind === "md") add(parse(piece.text));
    else if (piece.kind === "block") {
      const b = piece.block;
      out.push("props" in b ? { type: b.type, props: { ...b.props } } : { type: b.type });
    } else if (piece.kind === "attrs") {
      if (piece.range) range = piece.attrs;
      else next = { ...(next ?? {}), ...piece.attrs };
    } else range = null;
  }
  return out;
}
