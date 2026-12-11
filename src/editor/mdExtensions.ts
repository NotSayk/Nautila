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
 *   <!-- image: largeur 100%, ajuster 70% -->     réduite (jusqu'à 70 %) pour tenir en bas de page
 *   <!-- image: flottante -->                     les paragraphes suivants remplissent d'abord la page
 *   <!-- sommaire -->                             sommaire (aussi [sommaire], [toc])
 *   <!-- sommaire: niveaux 1-2, titre "Table des matières" -->   niveaux retenus et titre propre
 *   <!-- hors sommaire -->                        le titre suivant n'entre pas au sommaire
 *   <!-- tableau: largeur 100%, colonnes 50% 15% 35% -->        largeur du tableau suivant et de ses colonnes
 *   <!-- table des figures -->                    liste des images légendées
 *   <!-- nouvelle section : paysage, 2 colonnes --> saut de section
 *
 * Les mots-clés existent en français et en anglais. Un commentaire seul sur sa ligne qui n'est pas
 * reconnu (faute de frappe, extension d'une version plus récente, note personnelle) devient un bloc
 * « comment » qui le garde tel quel : il est rendu à l'identique par read_page et n'est jamais collé au
 * bloc qui le suit (un tableau juste après un commentaire inconnu serait sinon lu comme un paragraphe).
 * Voir aussi `resolveComments`, qui applique à l'export ceux que cette version reconnaît.
 */

export type Align = "left" | "center" | "right" | "justify";

/** Bloc produit directement par une extension. */
export type ExtBlock =
  | { type: "pageBreak" }
  | { type: "toc"; props?: TocOptions }
  | { type: "figures" }
  | { type: "spacer"; props: { height: number } }
  | { type: "sectionBreak"; props: { orientation: "" | "portrait" | "landscape"; columns: 1 | 2 } }
  | { type: "coverPage"; props: Record<string, string> }
  /** Commentaire non reconnu, gardé tel quel (`text` : ce qu'il y a entre « <!-- » et « --> »). */
  | { type: "comment"; props: { text: string; glue?: boolean } };

/** Options du sommaire : niveaux retenus (de minLevel à maxLevel), titre affiché au-dessus. */
export type TocOptions = { minLevel?: number; maxLevel?: number; title?: string };

/** Niveaux d'un sommaire (options du bloc) ; null : ceux du style du document (voir docStyleCss). */
export function tocRange(props: Record<string, unknown> | undefined): { min: number; max: number } | null {
  const min = Math.min(6, Math.max(1, Math.round(Number(props?.minLevel) || 1)));
  const max = Math.round(Number(props?.maxLevel) || 0);
  if (!max && min === 1) return null;
  return { min, max: max ? Math.max(min, Math.min(6, max)) : 6 };
}

/** Réglages d'un bloc à venir. */
export type BlockAttrs = {
  align?: Align;
  width?: { value: number; unit: "%" | "mm" | "px" };
  /** Image : réduite jusqu'à cette largeur (% de la largeur du texte) pour tenir dans la place restante. */
  fit?: number;
  /** Image : les paragraphes qui suivent remplissent d'abord la page, l'image vient après. */
  defer?: boolean;
  /** Titre : absent du sommaire. */
  tocExclude?: boolean;
  /** Tableau : largeur (% de la largeur du texte). */
  tableWidth?: number;
  /** Tableau : parts de chaque colonne (en %, ramenées à 100). */
  columns?: number[];
  /** Tableau : ces parts telles qu'écrites (« 42% 13% 45% »), rendues telles quelles par read_page. */
  columnsText?: string;
};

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

/** Largeur minimale d'une image réduite pour tenir en bas de page, faute de valeur donnée (%). */
export const DEFAULT_FIT = 50;

const FIT_WORDS = /^(ajuster|ajustee?|reduire|reduite|fit|shrink|shrink-?to-?fit)$/;
const DEFER_WORDS = /^(flottante?|flotter|differee?|floating|deferred|defer)$/;

function parseImageAttrs(text: string): BlockAttrs {
  const attrs: BlockAttrs = {};
  const tokens = fold(text)
    .replace(/(ajuster|fit)\s*[:=]\s*/g, "$1 ")
    .split(/[,;\s]+/)
    .filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].replace(/^(largeur|width|taille|size|align|alignement)=?/, "");
    if (!token) continue;
    if (FIT_WORDS.test(token)) {
      // « ajuster 70% » : largeur minimale ; « ajuster » seul : DEFAULT_FIT.
      const pct = /^(\d+(?:\.\d+)?)%?$/.exec(tokens[i + 1] ?? "");
      attrs.fit = pct ? Math.min(100, Math.max(5, Number(pct[1]))) : DEFAULT_FIT;
      if (pct) i++;
      continue;
    }
    if (DEFER_WORDS.test(token)) {
      attrs.defer = true;
      continue;
    }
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

/**
 * Options du sommaire (« niveaux 1-2 », « profondeur 3 », « titre "Table des matières" ») ; null si
 * le texte en contient d'autres. `raw` garde la casse et les accents du titre.
 */
export function parseTocOptions(raw: string): TocOptions | null {
  const options: TocOptions = {};
  const quoted = /(?:titre|title|intitule)\s*[:=]?\s*(?:"([^"]*)"|«\s*([^»]*?)\s*»|“([^”]*)”|'([^']*)')/i.exec(raw);
  let rest = raw;
  if (quoted) {
    const title = (quoted[1] ?? quoted[2] ?? quoted[3] ?? quoted[4] ?? "").trim();
    if (title) options.title = title.slice(0, 200);
    rest = raw.slice(0, quoted.index) + raw.slice(quoted.index + quoted[0].length);
  }
  for (const part of fold(rest).split(/[,;]+/)) {
    const p = part.trim();
    if (!p) continue;
    let m = /^(?:niveaux?|levels?)\s*[:=]?\s*([1-6])\s*(?:-|–|a|à|to|\.\.)\s*([1-6])$/.exec(p);
    if (m) {
      const [a, b] = [Number(m[1]), Number(m[2])].sort((x, y) => x - y);
      options.minLevel = a;
      options.maxLevel = b;
      continue;
    }
    m = /^(?:niveaux?|levels?)\s*[:=]?\s*([1-6])$/.exec(p);
    if (m) {
      options.minLevel = 1;
      options.maxLevel = Number(m[1]);
      continue;
    }
    m = /^(?:profondeur|depth|max(?:imum)?|jusqu'?au niveau|up to level)\s*[:=]?\s*([1-6])$/.exec(p);
    if (m) {
      options.maxLevel = Number(m[1]);
      continue;
    }
    return null;
  }
  return options;
}

/** Réglages d'un tableau (« largeur 100%, colonnes 50% 15% 35% ») ; null si rien n'est reconnu. */
function parseTableAttrs(text: string): BlockAttrs | null {
  const attrs: BlockAttrs = {};
  for (const part of fold(text).split(/[,;]+/)) {
    const p = part.trim();
    if (!p) continue;
    let m = /^(?:largeur|width)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*%?$/.exec(p);
    if (m) {
      attrs.tableWidth = Math.min(100, Math.max(10, Number(m[1].replace(",", "."))));
      continue;
    }
    if (/^(?:largeur|width)\s*[:=]?\s*(pleine|totale|full|page)$/.test(p)) {
      attrs.tableWidth = 100;
      continue;
    }
    m = /^(?:colonnes|columns|cols)\s*[:=]?\s*(.+)$/.exec(p);
    if (m) {
      const shares = m[1].split(/[\s/|]+/).filter(Boolean);
      const values = shares.map((v) => /^(\d+(?:[.,]\d+)?)%?$/.exec(v)?.[1]).map((v) => Number(v?.replace(",", ".")));
      if (!values.length || values.some((v) => !Number.isFinite(v) || v <= 0)) return null;
      attrs.columns = values.slice(0, 50);
      attrs.columnsText = shares.slice(0, 50).join(" ");
      continue;
    }
    return null;
  }
  if (attrs.columns && attrs.tableWidth === undefined) attrs.tableWidth = 100;
  return attrs.tableWidth !== undefined ? attrs : null;
}

/** Commentaire d'une seule ligne reconnu : ce qu'il devient ; null s'il n'est pas une extension. */
function directive(inner: string, hasEnd: () => boolean): Piece | null {
  const text = fold(inner);
  if (/^(saut de page|page ?break|new ?page)$/.test(text)) return { kind: "block", block: { type: "pageBreak" } };
  if (/^(sommaire|table des matieres|toc|table of contents)$/.test(text))
    return { kind: "block", block: { type: "toc" } };
  const toc = /^\s*(?:sommaire|table des mati[eè]res|toc|table of contents)\s*[:=]\s*(.+)$/i.exec(inner);
  if (toc) {
    const options = parseTocOptions(toc[1]);
    if (options) return { kind: "block", block: Object.keys(options).length ? { type: "toc", props: options } : { type: "toc" } };
  }
  if (/^(hors[ -]sommaire|pas (dans le|au) sommaire|sans sommaire|no ?toc|not in toc|exclude from toc|hors toc)$/.test(text))
    return { kind: "attrs", attrs: { tocExclude: true }, range: false };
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
  m = /^(?:tableau|table)\s*[:=]\s*(.+)$/.exec(text);
  if (m) {
    const attrs = parseTableAttrs(m[1]);
    return attrs ? { kind: "attrs", attrs, range: false } : null;
  }
  m = /^(?:nouvelle section|new section|section)\s*:?\s*(.*)$/.exec(text);
  if (m) {
    const orientation = /paysage|landscape/.test(m[1]) ? "landscape" : /portrait/.test(m[1]) ? "portrait" : "";
    const columns = /\b2\b|deux|two/.test(m[1]) ? 2 : 1;
    return { kind: "block", block: { type: "sectionBreak", props: { orientation, columns } } };
  }
  return null;
}

const LATEX_BREAK = /^\s*\\(?:newpage|pagebreak|clearpage)\s*$/;
/** Ligne d'un tableau Markdown, et ligne de séparation sous son en-tête. */
const TABLE_ROW = /^\s{0,3}\|.*\|\s*$/;
const TABLE_DELIMITER = /^\s{0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/;
const TOC_LINE = /^\s*\[(?:sommaire|toc|table des matières|\[_toc_\])\]\s*$/i;
const COVER_START = /^\s*<!--\s*(page de garde|cover ?page|title ?page|cover)(?=\s|:|-->|$)\s*:?\s*(.*)$/i;

/**
 * Découpe un Markdown en morceaux : texte Markdown ordinaire, blocs des extensions et réglages du
 * bloc suivant. Les blocs de code sont laissés tels quels.
 */
/** Commentaire gardé tel quel ; `glue` : écrit juste au-dessus de la ligne suivante, sans ligne vide. */
const commentBlock = (text: string, next: string | undefined): ExtBlock => ({
  type: "comment",
  props: next?.trim() ? { text, glue: true } : { text },
});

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
    // Commentaire non reconnu, en début de ligne (pas dans une liste) : gardé tel quel, à part.
    if (comment && /^<!--/.test(line)) {
      flush();
      pieces.push({ kind: "block", block: commentBlock(comment[1], lines[i + 1]) });
      continue;
    }
    if (/^<!--/.test(line) && !line.includes("-->")) {
      let j = i;
      while (j + 1 < lines.length && !lines[j].includes("-->")) j++;
      const end = lines[j].indexOf("-->");
      if (end >= 0 && !lines[j].slice(end + 3).trim()) {
        flush();
        const text = [line.slice(4), ...lines.slice(i + 1, j), lines[j].slice(0, end)].join("\n");
        pieces.push({ kind: "block", block: commentBlock(text, lines[j + 1]) });
        i = j;
        continue;
      }
    }
    // En-tête de tableau collé à un paragraphe : une ligne vide avant, pour qu'il reste un tableau.
    if (TABLE_ROW.test(line) && TABLE_DELIMITER.test(lines[i + 1] ?? "")) {
      const prev = buffer[buffer.length - 1];
      if (prev !== undefined && prev.trim() && !TABLE_ROW.test(prev)) buffer.push("");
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
    // Largeur en % gardée telle quelle, avec la largeur en pixels qui lui correspondait : une image
    // redimensionnée à la main ensuite (autre largeur) n'est plus « en % », voir imageWidthPercent.
    if (w.unit === "%") {
      props.relWidth = w.value;
      props.relWidthPx = props.previewWidth;
    } else {
      props.relWidth = 0;
      props.relWidthPx = 0;
    }
  }
  if (block.type === "image") {
    if (attrs.fit) props.fit = attrs.fit;
    if (attrs.defer) props.defer = true;
  }
  if (attrs.tocExclude && block.type === "heading") props.tocExclude = true;
  if (attrs.tableWidth && block.type === "table") {
    props.tableWidth = attrs.tableWidth;
    // Largeurs des colonnes en pixels (celles de l'éditeur), tirées des parts demandées.
    const content = block.content as { type?: string; columnWidths?: unknown[]; rows?: { cells?: unknown[] }[] };
    const count = content?.rows?.[0]?.cells?.length ?? 0;
    if (attrs.columns && content?.type === "tableContent" && count) {
      const shares = Array.from({ length: count }, (_, i) => attrs.columns![i] ?? attrs.columns![attrs.columns!.length - 1]);
      const total = shares.reduce((a, b) => a + b, 0);
      const width = (contentWidth * attrs.tableWidth) / 100;
      const widths = shares.map((v) => Math.max(20, Math.round((width * v) / total)));
      block.content = { ...content, columnWidths: widths };
      // Parts écrites, gardées telles quelles tant que les colonnes ne sont pas redimensionnées.
      props.tableColumns = attrs.columnsText ?? "";
      props.tableColumnsPx = widths.join(" ");
    }
  }
  block.props = props;
}

/**
 * Largeur d'une image en % du texte, si elle a été donnée ainsi (<!-- image: largeur 60% -->) et que
 * l'image n'a pas été redimensionnée depuis ; null sinon (sa largeur est alors `previewWidth`, en px).
 */
export function imageWidthPercent(props: Record<string, unknown> | undefined): number | null {
  const pct = Number(props?.relWidth);
  if (!(pct > 0)) return null;
  return Math.round(Number(props?.previewWidth)) === Math.round(Number(props?.relWidthPx)) ? pct : null;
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

/**
 * Applique, pour l'export, les commentaires gardés tels quels (blocs « comment ») que cette version
 * reconnaît : un bloc d'extension prend leur place, des réglages vont au bloc suivant. Une page
 * enregistrée par une version plus ancienne de l'application, qui ne connaissait pas une extension,
 * l'a gardée en commentaire : elle compte ainsi quand même au PDF.
 */
export function resolveComments<T extends LooseBlock & { id?: string }>(blocks: T[], contentWidth = 673): T[] {
  const out: T[] = [];
  let next: BlockAttrs | null = null;
  for (const b of blocks) {
    let block = b.children?.length ? { ...b, children: resolveComments(b.children as T[], contentWidth) } : b;
    if (block.type === "comment") {
      const pieces = splitExtensions(`<!--${String(block.props?.text ?? "")}-->`);
      const piece = pieces.length === 1 ? pieces[0] : undefined;
      if (piece?.kind === "block" && piece.block.type !== "comment") {
        const ext = piece.block;
        out.push({ id: block.id, type: ext.type, ...("props" in ext ? { props: { ...ext.props } } : {}) } as T);
        continue;
      }
      if (piece?.kind === "attrs" && !piece.range) {
        next = { ...(next ?? {}), ...piece.attrs };
        continue;
      }
      out.push(block);
      continue;
    }
    if (next) {
      block = { ...block, props: { ...(block.props ?? {}) } };
      applyAttrs(block, next, contentWidth);
      next = null;
    }
    out.push(block);
  }
  return out;
}

/** Mots des étiquettes de réglages (`{n}`, `{a}`, `{b}`, `{list}` remplacés). */
export type SettingWords = {
  levels: string;
  tableWidth: string;
  columns: string;
  imageWidth: string;
  fit: string;
  defer: string;
  noToc: string;
};

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

/**
 * Réglages de mise en page d'un bloc, en clair pour l'éditeur (« Largeur 100 % · colonnes 50 / 15 / 35 % »,
 * « ajuster 70 % · flottante », « Niveaux 1–2 », « hors sommaire ») ; "" s'il n'en a pas.
 * `colwidths` : largeurs (px) des colonnes d'un tableau, si toutes sont connues.
 */
export function settingLabel(
  type: string,
  props: Record<string, unknown>,
  words: SettingWords,
  colwidths?: number[],
): string {
  const parts: string[] = [];
  if (type === "toc") {
    const range = tocRange(props);
    if (range) parts.push(fill(words.levels, { a: range.min, b: range.max }));
  } else if (type === "heading") {
    if (props.tocExclude === true) parts.push(words.noToc);
  } else if (type === "table") {
    const width = Number(props.tableWidth);
    if (width > 0) {
      parts.push(fill(words.tableWidth, { n: Math.round(width) }));
      if (colwidths?.length && colwidths.every((w) => w > 0)) {
        const total = colwidths.reduce((a, b) => a + b, 0);
        parts.push(fill(words.columns, { list: colwidths.map((w) => Math.round((w / total) * 100)).join(" / ") }));
      }
    }
  } else if (type === "image") {
    const percent = imageWidthPercent(props);
    if (percent) parts.push(fill(words.imageWidth, { n: Math.round(percent) }));
    const fit = Number(props.fit);
    if (fit > 0) parts.push(fill(words.fit, { n: Math.round(fit) }));
    if (props.defer === true) parts.push(words.defer);
  }
  return parts.join(" · ");
}
