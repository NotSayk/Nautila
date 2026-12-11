import { useEffect, useState } from "react";
import * as Y from "yjs";
import { cleanBand, type Band, type Margins } from "../export/printSettings";
import { DOC_FONTS, fontStack, isDocFont, type DocFontKey } from "./docFonts";
import { readSheetSettings, sheetMap } from "./sheetSettings";

/**
 * Style d'un document (surtout les documents en feuilles A4) : polices, tailles, couleurs, code,
 * tableaux, alignement, en-tête et pied de page. Gardé dans le document de la page (carte
 * `docstyle`), donc synchronisé, partagé et dans l'historique, et modifiable par les IA (outil
 * update_page du serveur). Les marges et le premier numéro de page restent dans les réglages de
 * feuille (sheetSettings.ts), dont le style ne fait qu'exposer les valeurs.
 *
 * Rétrocompatibilité : un document sans style (ou au thème « nautila » sans réglage) ne produit
 * aucune règle CSS, son rendu ne change pas. Chaque valeur absente garde le rendu habituel.
 */

export const DOC_THEMES = ["nautila", "rapport-sobre", "moderne"] as const;
export type DocTheme = (typeof DOC_THEMES)[number];

export const HEADING_LEVELS = ["h1", "h2", "h3", "h4"] as const;
export type HeadingLevel = (typeof HEADING_LEVELS)[number];

export type HeadingStyle = {
  /** #rrggbb */
  color?: string;
  /** Taille en points. */
  size?: number;
  bold?: boolean;
  italic?: boolean;
  uppercase?: boolean;
  align?: "left" | "center" | "right";
  /**
   * Titres de niveau 1 seulement : "always" chacun commence une nouvelle page ; "auto" seulement
   * si la page en cours est remplie à plus de AUTO_BREAK_FILL (sinon un espace au-dessus) ;
   * "never" (par défaut) aucun saut.
   */
  pageBreakBefore?: PageBreakBefore;
};

export const PAGE_BREAK_BEFORE = ["always", "auto", "never"] as const;
export type PageBreakBefore = (typeof PAGE_BREAK_BEFORE)[number];
/** "auto" : un titre de niveau 1 change de page au-delà de cette part de la page remplie. */
export const AUTO_BREAK_FILL = 0.6;

export const CODE_STYLES = ["default", "plain", "subtle", "bordered"] as const;
export type CodeStyle = (typeof CODE_STYLES)[number];
export const INLINE_CODE_STYLES = ["default", "plain", "subtle"] as const;
export type InlineCodeStyle = (typeof INLINE_CODE_STYLES)[number];
export const TABLE_BORDERS = ["default", "all", "horizontal", "outer", "none"] as const;
export type TableBorders = (typeof TABLE_BORDERS)[number];
export const TABLE_HEADERS = ["default", "bold", "shaded", "plain"] as const;
export type TableHeader = (typeof TABLE_HEADERS)[number];

export type TableStyle = {
  borders?: TableBorders;
  header?: TableHeader;
  /** Une ligne sur deux légèrement teintée. */
  stripes?: boolean;
  /** #rrggbb */
  borderColor?: string;
  /** "auto" (par défaut) : largeur du contenu ; "full" : toute la largeur du texte. */
  width?: TableWidth;
};

export const TABLE_WIDTHS = ["auto", "full"] as const;
export type TableWidth = (typeof TABLE_WIDTHS)[number];

/** Sommaire : niveaux de titre retenus par défaut (1 à `depth`) ; absent : tous. */
export type TocStyle = { depth?: number };

export type DocStyle = {
  /** Thème de départ ; les autres valeurs le surchargent. */
  theme?: DocTheme;
  fonts?: { body?: DocFontKey; headings?: DocFontKey; code?: DocFontKey };
  /** Taille du texte en points (feuilles et PDF). */
  fontSize?: number;
  /** Interligne (multiple de la taille du texte). */
  lineHeight?: number;
  /** Espace après chaque paragraphe, en points. */
  paragraphSpacing?: number;
  /** #rrggbb */
  textColor?: string;
  /** Couleur d'accent unique : titres sans couleur propre, liens, filets. */
  accentColor?: string;
  headings?: Partial<Record<HeadingLevel, HeadingStyle>>;
  /** Alignement du texte courant. */
  align?: "left" | "justify";
  /**
   * Langue du document (« fr », « en », « fr-CA »…) : typographie (espaces insécables du français)
   * et coupure des mots. Absente : la langue de l'interface.
   */
  lang?: string;
  /** Coupure des mots du texte courant. Absente : oui quand le texte est justifié. */
  hyphenate?: boolean;
  inlineCode?: InlineCodeStyle;
  codeBlock?: CodeStyle;
  /** Couleurs de la coloration syntaxique des blocs de code (oui par défaut). */
  codeHighlight?: boolean;
  table?: TableStyle;
  toc?: TocStyle;
  header?: Band;
  footer?: Band;
  /** En-tête et pied de page aussi sur les pages de garde (non par défaut). */
  bandsOnCover?: boolean;
  /** Typographie de l'en-tête et du pied : taille en points, couleur. */
  bandSize?: number;
  bandColor?: string;
  /** Marges des feuilles en mm (gardées dans les réglages de feuille ; un thème peut en proposer). */
  margins?: Margins;
};

const HEX = /^#[0-9a-f]{6}$/i;
/** Étiquette de langue (BCP 47 simplifiée) : fr, en, fr-ca, pt-br… */
export const LANG = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i;
const hex = (v: unknown) => (typeof v === "string" && HEX.test(v) ? v.toLowerCase() : undefined);
const num = (v: unknown, min: number, max: number, step = 0.5) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v / step) * step)) : undefined;
const oneOf = <T extends string>(list: readonly T[], v: unknown) => (list.includes(v as T) ? (v as T) : undefined);
const bool = (v: unknown) => (typeof v === "boolean" ? v : undefined);
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Retire les clés indéfinies (et un objet resté vide). */
function compact<T extends Record<string, unknown>>(o: T): T | undefined {
  const out = {} as Record<string, unknown>;
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return Object.keys(out).length ? (out as T) : undefined;
}

function cleanMargins(v: unknown): Margins | undefined {
  const m = obj(v);
  if (!m) return undefined;
  const side = (x: unknown) => num(x, 0, 80, 0.5);
  const out = { top: side(m.top), right: side(m.right), bottom: side(m.bottom), left: side(m.left) };
  return out.top !== undefined && out.right !== undefined && out.bottom !== undefined && out.left !== undefined
    ? (out as Margins)
    : undefined;
}

function cleanHeading(v: unknown, level: HeadingLevel): HeadingStyle | undefined {
  const h = obj(v);
  if (!h) return undefined;
  return compact({
    color: hex(h.color),
    size: num(h.size, 6, 48),
    bold: bool(h.bold),
    italic: bool(h.italic),
    uppercase: bool(h.uppercase),
    align: oneOf(["left", "center", "right"] as const, h.align),
    pageBreakBefore: level === "h1" ? oneOf(PAGE_BREAK_BEFORE, h.pageBreakBefore) : undefined,
  });
}

/** Ne garde d'un style que les valeurs reconnues (il vient d'autres appareils et des IA). */
export function cleanDocStyle(raw: unknown): DocStyle {
  const r = obj(raw);
  if (!r) return {};
  const fonts = obj(r.fonts);
  const headings = obj(r.headings);
  const table = obj(r.table);
  const band = (v: unknown) => {
    if (!obj(v)) return undefined;
    return cleanBand(v, { left: "", center: "", right: "" });
  };
  const style: DocStyle = {
    theme: oneOf(DOC_THEMES, r.theme),
    fonts: fonts
      ? compact({
          body: isDocFont(fonts.body) ? fonts.body : undefined,
          headings: isDocFont(fonts.headings) ? fonts.headings : undefined,
          code: isDocFont(fonts.code) ? fonts.code : undefined,
        })
      : undefined,
    fontSize: num(r.fontSize, 6, 24),
    lineHeight: num(r.lineHeight, 0.8, 3, 0.05),
    paragraphSpacing: num(r.paragraphSpacing, 0, 48),
    textColor: hex(r.textColor),
    accentColor: hex(r.accentColor),
    headings: headings
      ? compact(Object.fromEntries(HEADING_LEVELS.map((l) => [l, cleanHeading(headings[l], l)])))
      : undefined,
    align: oneOf(["left", "justify"] as const, r.align),
    lang: typeof r.lang === "string" && LANG.test(r.lang) ? r.lang.toLowerCase() : undefined,
    hyphenate: bool(r.hyphenate),
    inlineCode: oneOf(INLINE_CODE_STYLES, r.inlineCode),
    codeBlock: oneOf(CODE_STYLES, r.codeBlock),
    codeHighlight: bool(r.codeHighlight),
    table: table
      ? compact({
          borders: oneOf(TABLE_BORDERS, table.borders),
          header: oneOf(TABLE_HEADERS, table.header),
          stripes: bool(table.stripes),
          borderColor: hex(table.borderColor),
          width: oneOf(TABLE_WIDTHS, table.width),
        })
      : undefined,
    toc: obj(r.toc) ? compact({ depth: num(obj(r.toc)!.depth, 1, 6, 1) }) : undefined,
    header: band(r.header),
    footer: band(r.footer),
    bandsOnCover: bool(r.bandsOnCover),
    bandSize: num(r.bandSize, 5, 16),
    bandColor: hex(r.bandColor),
    margins: cleanMargins(r.margins),
  };
  return compact(style as Record<string, unknown>) ?? {};
}

/** Thèmes prêts : « nautila » est le rendu habituel (aucune règle). */
export const THEMES: Record<DocTheme, { label: string; description: string; style: DocStyle }> = {
  nautila: { label: "Nautila", description: "le rendu habituel de l'application", style: {} },
  "rapport-sobre": {
    label: "Rapport sobre",
    description:
      "rapport universitaire : serif (Tinos, type Times) 12 pt, interligne 1,5, texte noir justifié, titres noirs, code sans fond, tableaux à filets fins, marges de 25 mm, numéro de page en pied",
    style: {
      fonts: { body: "tinos", headings: "tinos", code: "jetbrains-mono" },
      fontSize: 12,
      lineHeight: 1.5,
      paragraphSpacing: 6,
      textColor: "#000000",
      accentColor: "#000000",
      headings: {
        h1: { size: 16, bold: true },
        h2: { size: 14, bold: true },
        h3: { size: 12, bold: true },
        h4: { size: 12, bold: false, italic: true },
      },
      align: "justify",
      inlineCode: "plain",
      codeBlock: "bordered",
      codeHighlight: false,
      table: { borders: "horizontal", header: "bold", stripes: false, borderColor: "#000000" },
      footer: { left: "", center: "{page}", right: "" },
      bandSize: 10,
      bandColor: "#000000",
      margins: { top: 25, right: 25, bottom: 25, left: 25 },
    },
  },
  moderne: {
    label: "Moderne",
    description:
      "sans-serif (Inter) 10,5 pt, un seul accent bleu pour les titres et les liens, code sur fond léger, tableaux zébrés, numéro de page à droite",
    style: {
      fonts: { body: "inter", headings: "inter", code: "jetbrains-mono" },
      fontSize: 10.5,
      lineHeight: 1.55,
      paragraphSpacing: 4,
      textColor: "#1f2328",
      accentColor: "#2563eb",
      headings: {
        h1: { size: 20, bold: true },
        h2: { size: 15, bold: true },
        h3: { size: 12.5, bold: true, color: "#1f2328" },
        h4: { size: 11, bold: true, color: "#57606a" },
      },
      align: "left",
      inlineCode: "subtle",
      codeBlock: "subtle",
      table: { borders: "horizontal", header: "shaded", stripes: true, borderColor: "#d0d7de" },
      footer: { left: "{titre}", center: "", right: "{page} / {pages}" },
      bandSize: 8.5,
      bandColor: "#57606a",
      margins: { top: 20, right: 20, bottom: 20, left: 20 },
    },
  },
};

/**
 * Fusion d'une modification partielle dans un style : les objets (polices, titres, tableau,
 * en-tête, pied) se fusionnent clé par clé ; une valeur `null` revient à celle du thème.
 */
export function mergeDocStyle(base: DocStyle, patch: Record<string, unknown> | null | undefined): DocStyle {
  if (!patch) return cleanDocStyle(base);
  const out: Record<string, unknown> = structuredClone(base as Record<string, unknown>);
  const merge = (target: Record<string, unknown>, src: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(src)) {
      if (v === null) delete target[k];
      else if (obj(v) && obj(target[k])) merge(target[k] as Record<string, unknown>, v as Record<string, unknown>);
      else if (obj(v)) {
        target[k] = {};
        merge(target[k] as Record<string, unknown>, v as Record<string, unknown>);
      } else target[k] = v;
    }
  };
  merge(out, patch);
  return cleanDocStyle(out);
}

/** Style effectif : le thème, surchargé par les réglages du document. */
export function resolveDocStyle(style: DocStyle): DocStyle {
  const { theme, ...own } = style;
  const base = THEMES[theme ?? "nautila"].style;
  return { ...mergeDocStyle(base, own as Record<string, unknown>), ...(theme ? { theme } : {}) };
}

/**
 * Langue du document (celle de l'interface par défaut) et coupure des mots du texte courant (par
 * défaut : quand il est justifié).
 */
export function docText(style: DocStyle, uiLang: string): { lang: string; hyphenate: boolean } {
  const s = resolveDocStyle(cleanDocStyle(style));
  return { lang: s.lang ?? uiLang, hyphenate: s.hyphenate ?? s.align === "justify" };
}

/** Vrai si le style ne change rien au rendu habituel. */
export const isDefaultDocStyle = (style: DocStyle) =>
  Object.keys(resolveDocStyle(style)).filter((k) => k !== "theme").length === 0;

/** Polices utilisées par un style effectif. */
export function docStyleFonts(resolved: DocStyle): DocFontKey[] {
  const f = resolved.fonts ?? {};
  return [f.body, f.headings, f.code].filter((x): x is DocFontKey => !!x);
}

// ---------- Rangement dans le document ----------

export const docStyleMap = (doc: Y.Doc) => doc.getMap<unknown>("docstyle");

export function readDocStyle(doc: Y.Doc | null): DocStyle {
  return doc ? cleanDocStyle(docStyleMap(doc).toJSON()) : {};
}

/**
 * Style enregistré dans le document, tel quel : avec les clés et valeurs que cette version ne connaît
 * pas (écrites par une version plus récente, ou par le serveur), que `readDocStyle` laisse de côté.
 */
export function storedDocStyle(doc: Y.Doc): Record<string, unknown> {
  return obj(docStyleMap(doc).toJSON()) ?? {};
}

/**
 * Remplace le style du document (les marges vont aux réglages de feuille). Les valeurs sont écrites
 * telles quelles : une clé ou une valeur inconnue de cette version est gardée, jamais retirée ni
 * transformée (le rendu, lui, ne lit que les valeurs reconnues : voir readDocStyle).
 */
export function writeDocStyle(doc: Y.Doc, style: DocStyle | Record<string, unknown>) {
  const map = docStyleMap(doc);
  const next = style as Record<string, unknown>;
  doc.transact(() => {
    for (const key of [...map.keys()]) if (!(key in next) || next[key] === undefined) map.delete(key);
    for (const [k, v] of Object.entries(next)) {
      if (k === "margins" || v === undefined) continue;
      if (JSON.stringify(map.get(k)) !== JSON.stringify(v)) map.set(k, v);
    }
  });
}

/** Fusionne `patch` dans un style tel quel (null retire une valeur), sans rien retirer d'inconnu. */
function mergeStored(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out = structuredClone(base);
  const merge = (target: Record<string, unknown>, src: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(src)) {
      if (v === null || v === undefined) delete target[k];
      else if (obj(v)) {
        if (!obj(target[k])) target[k] = {};
        merge(target[k] as Record<string, unknown>, v as Record<string, unknown>);
        if (!Object.keys(target[k] as object).length) delete target[k];
      } else target[k] = structuredClone(v);
    }
  };
  merge(out, patch);
  return out;
}

/** Style suivi en direct (autre appareil, IA, annulation). */
export function useDocStyle(doc: Y.Doc | null): DocStyle {
  const [style, setStyle] = useState(() => readDocStyle(doc));
  useEffect(() => {
    setStyle(readDocStyle(doc));
    if (!doc) return;
    const map = docStyleMap(doc);
    const update = () => setStyle(readDocStyle(doc));
    map.observeDeep(update);
    return () => map.unobserveDeep(update);
  }, [doc]);
  return style;
}

// ---------- Feuille de style ----------

/** Où s'appliquent les réglages : dans l'éditeur (feuilles A4 comprises) ou dans le document exporté (PDF). */
type Targets = {
  body: string[];
  /** Taille du texte (l'éditeur la reçoit par la variable des feuilles). */
  size: string[];
  paragraphs: string[];
  /** Paragraphes sans alignement propre. */
  justify: string[];
  headings: Record<HeadingLevel, string[]>;
  allHeadings: string[];
  links: string[];
  inlineCode: string[];
  codeBlock: string[];
  codeInner: string[];
  codeTokens: string[];
  table: string[];
  cells: string[];
  headCells: string[];
  stripeRows: string[];
  quote: string[];
  toc: string[];
  /** Entrées d'un sommaire sans niveaux propres, par niveau (data-level). */
  tocEntries: string[];
  /** Tableaux sans largeur propre. */
  autoTables: string[];
  band: string[];
  coverTitle: string[];
  /** Texte courant, où les mots peuvent être coupés. */
  hyphenText: string[];
  /** Jamais de coupure : titres, tableaux, code, légendes, sommaire, intertitres. */
  noHyphens: string[];
};

const bnHeading = (n: number) =>
  n === 1
    ? [
        '.bn-editor .bn-block-content[data-content-type="heading"]:not([data-level])',
        '.bn-editor .bn-block-content[data-content-type="heading"][data-level="1"]',
      ]
    : [`.bn-editor .bn-block-content[data-content-type="heading"][data-level="${n}"]`];

const EDITOR: Targets = {
  body: [".bn-editor", ".page-title"],
  size: [],
  paragraphs: ['.bn-editor .bn-block-content[data-content-type="paragraph"]'],
  justify: [
    '.bn-editor .bn-block-content[data-content-type="paragraph"]:not([data-text-alignment])',
    '.bn-editor .bn-block-content:is([data-content-type="bulletListItem"], [data-content-type="numberedListItem"]):not([data-text-alignment])',
  ],
  headings: { h1: [...bnHeading(1), ".bn-editor .toc-title"], h2: bnHeading(2), h3: bnHeading(3), h4: bnHeading(4) },
  allHeadings: [
    '.bn-editor .bn-block-content[data-content-type="heading"]',
    ".bn-editor .toc-title",
    ".page-title",
    ".bn-editor :is(.nt-cover-title, .nt-cover-subtitle)",
  ],
  links: [".bn-editor a"],
  inlineCode: [".bn-editor .bn-inline-content code"],
  codeBlock: ['.bn-editor .bn-block-content[data-content-type="codeBlock"]'],
  codeInner: ['.bn-editor .bn-block-content[data-content-type="codeBlock"] > pre'],
  codeTokens: ['.bn-editor .bn-block-content[data-content-type="codeBlock"] pre span'],
  table: [".bn-editor table"],
  cells: [".bn-editor table :is(td, th)"],
  headCells: [".bn-editor table tr:first-child > :is(td, th)"],
  stripeRows: [".bn-editor table tr:nth-child(2n+3) > :is(td, th)"],
  quote: ['.bn-editor .bn-block-content[data-content-type="quote"] blockquote'],
  toc: [".bn-editor .toc button"],
  tocEntries: [".bn-editor .toc:not([data-levels]) button"],
  autoTables: ['.bn-editor [data-content-type="table"]:not([data-table-width]) table'],
  band: [".sheet-band"],
  coverTitle: [".bn-editor .nt-cover-title"],
  hyphenText: [
    '.bn-editor .bn-block-content:is([data-content-type="paragraph"], [data-content-type="bulletListItem"], [data-content-type="numberedListItem"], [data-content-type="checkListItem"], [data-content-type="quote"])',
  ],
  noHyphens: [".bn-editor .bn-inline-content code", ".bn-editor :is(td, th)"],
};

const EXPORT: Targets = {
  body: [".page"],
  size: [".page", ".page.small"],
  paragraphs: [".page p"],
  justify: [".page p:not([style*='text-align'])", ".page li:not([style*='text-align'])"],
  headings: { h1: [".page .h1"], h2: [".page .h2"], h3: [".page .h3"], h4: [".page .h4"] },
  allHeadings: [".page h1.title", ".page :is(.h1, .h2, .h3, .h4, .h5, .h6, .nt-cover-title, .nt-cover-subtitle)"],
  links: [".page a:not(.toc a)"],
  inlineCode: [".page :not(pre) > code"],
  codeBlock: [".page pre.code"],
  codeInner: [],
  codeTokens: [".page pre.code span"],
  table: [".page table"],
  cells: [".page :is(td, th)"],
  // (ligne d'en-tête dans <thead> quand le tableau en a une, sinon la première ligne)
  headCells: [".page table > :is(thead, tbody:not(thead ~ tbody)) > tr:first-child > :is(td, th)"],
  stripeRows: [
    ".page table > thead ~ tbody > tr:nth-child(2n) > :is(td, th)",
    ".page table > tbody:not(thead ~ tbody) > tr:nth-child(2n+3) > :is(td, th)",
  ],
  quote: [".page blockquote"],
  toc: [".page .toc a"],
  tocEntries: [".page .toc:not([data-levels]) a"],
  autoTables: [".page .table > table:not([data-width])"],
  band: [],
  coverTitle: [".page .nt-cover-title"],
  hyphenText: [".page p", ".page li", ".page blockquote", ".page dd"],
  noHyphens: [
    ".page :is(h1, h2, h3, h4, h5, h6, td, th, pre, code, figcaption, nav, summary, .nt-cover, p.lead)",
    ".page :is(td, th, figcaption, nav, .nt-cover) *",
  ],
};

/** Fond très léger tiré d'une couleur (lignes zébrées, en-têtes de tableau). */
function tint(color: string, alpha: number) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Feuille de style d'un style de document, limitée à `scope`. `target` : l'éditeur (feuilles A4 et
 * page libre) ou le document exporté (HTML, impression, PDF), où les règles passent en !important
 * pour l'emporter sur le style de texte de l'utilisateur. Les deux sont tirées des mêmes valeurs :
 * les feuilles et le PDF ont la même mise en forme.
 */
export function docStyleCss(style: DocStyle, target: "editor" | "export", scope: string): string {
  const s = resolveDocStyle(cleanDocStyle(style));
  const T = target === "editor" ? EDITOR : EXPORT;
  const imp = target === "export" ? " !important" : "";
  const rules: string[] = [];
  const sel = (list: string[]) => list.map((x) => `${scope} ${x}`).join(", ");
  const rule = (list: string[], decl: (string | false | 0 | null | undefined)[]) => {
    const d = decl.filter((x): x is string => !!x);
    if (list.length && d.length) rules.push(`${sel(list)} { ${d.map((x) => `${x}${imp}`).join("; ")}; }`);
  };
  const fonts = s.fonts ?? {};
  const accent = s.accentColor;

  // Texte courant
  rule(T.body, [
    fonts.body && `font-family: ${fontStack(fonts.body)}`,
    s.textColor && `color: ${s.textColor}`,
    s.lineHeight && `line-height: ${s.lineHeight}`,
  ]);
  if (s.textColor && target === "editor") rule([".bn-container"], [`--bn-colors-editor-text: ${s.textColor}`]);
  if (s.fontSize && target === "export")
    rules.push(`@media print { ${sel(T.size)} { font-size: ${s.fontSize}pt !important; } }`);
  if (s.lineHeight && target === "editor")
    rule(
      ['.bn-editor .bn-block-content:not([data-content-type="heading"]) .bn-inline-content'],
      [`line-height: ${s.lineHeight}`],
    );
  if (s.paragraphSpacing !== undefined)
    rule(
      T.paragraphs,
      target === "editor"
        ? [`padding-bottom: ${s.paragraphSpacing}pt`]
        : ["margin-top: 0", `margin-bottom: ${s.paragraphSpacing}pt`],
    );
  if (s.align === "justify") rule(T.justify, ["text-align: justify"]);
  // Coupure des mots du texte courant (oui par défaut quand il est justifié), trois lettres au moins de
  // chaque côté ; en français, l'export place lui-même les coupures possibles (voir typography.ts).
  if (s.hyphenate ?? s.align === "justify") {
    rule(T.hyphenText, [
      "hyphens: auto",
      "-webkit-hyphens: auto",
      "hyphenate-limit-chars: 6 3 3",
      "-webkit-hyphenate-limit-before: 3",
      "-webkit-hyphenate-limit-after: 3",
    ]);
    rule(T.noHyphens, ["hyphens: manual", "-webkit-hyphens: manual"]);
  } else if (s.hyphenate === false) rule(T.hyphenText, ["hyphens: manual", "-webkit-hyphens: manual"]);
  // Code en ligne d'un texte justifié : ses espaces gardent leur chasse, la justification se reporte
  // sur les espaces du texte autour (le code peut toujours passer à la ligne).
  if (s.align === "justify") rule(T.inlineCode, ["text-justify: none"]);

  // Titres
  rule(T.allHeadings, [fonts.headings && `font-family: ${fontStack(fonts.headings)}`]);
  for (const level of HEADING_LEVELS) {
    const h = s.headings?.[level] ?? {};
    const color = h.color ?? accent;
    const decl = [
      color && `color: ${color}`,
      h.size && (target === "editor" ? `--level: ${h.size}pt` : undefined),
      h.size && `font-size: ${h.size}pt`,
      h.bold !== undefined && `font-weight: ${h.bold ? 700 : 400}`,
      h.italic !== undefined && `font-style: ${h.italic ? "italic" : "normal"}`,
      h.uppercase && "text-transform: uppercase",
      h.uppercase && "letter-spacing: 0.03em",
      h.align && `text-align: ${h.align}`,
    ];
    rule(T.headings[level], decl);
    // Les titres de l'éditeur portent la couleur sur leur texte (style de texte de l'utilisateur).
    if (target === "editor" && color)
      rule(
        T.headings[level].map((x) => `${x} .bn-inline-content`),
        [`color: ${color}`],
      );
  }
  // Titre de la page de garde : couleur des titres de niveau 1.
  const coverColor = s.headings?.h1?.color ?? accent;
  rule(T.coverTitle, [coverColor && `color: ${coverColor}`]);
  if (accent) {
    rule(T.links, [`color: ${accent}`]);
    rule(T.quote, [`border-left-color: ${accent}`]);
  }

  // Code
  const mono = fonts.code ? fontStack(fonts.code) : null;
  if (s.inlineCode === "plain")
    rule(T.inlineCode, [
      "background: none",
      "padding: 0",
      "border-radius: 0",
      "color: inherit",
      mono && `font-family: ${mono}`,
      "font-size: 0.92em",
    ]);
  else if (s.inlineCode === "subtle")
    rule(T.inlineCode, [
      `background: ${tint(s.textColor ?? "#37352f", 0.07)}`,
      "padding: 0.1em 0.3em",
      "border-radius: 3px",
      "color: inherit",
      mono && `font-family: ${mono}`,
      "font-size: 0.9em",
    ]);
  else if (mono) rule(T.inlineCode, [`font-family: ${mono}`]);

  const block = s.codeBlock;
  if (block && block !== "default") {
    const box =
      block === "plain"
        ? ["background: none", "border: 0", "border-radius: 0"]
        : block === "bordered"
          ? ["background: none", `border: 0.75pt solid ${s.table?.borderColor ?? "#9b9a97"}`, "border-radius: 0"]
          : [`background: ${tint(s.textColor ?? "#37352f", 0.05)}`, "border: 0", "border-radius: 4px"];
    rule(T.codeBlock, [
      ...box,
      ...(target === "export" ? [block === "plain" ? "padding: 0" : "padding: 8px 10px"] : []),
    ]);
    if (target === "editor") rule(T.codeInner, [block === "plain" ? "padding: 24px 0 4px" : "padding: 24px 10px 8px"]);
  }
  if (mono) rule([...T.codeBlock, ...T.codeBlock.map((x) => `${x} :is(pre, code)`)], [`font-family: ${mono}`]);
  if (s.codeHighlight === false) rule(T.codeTokens, ["color: inherit", "font-style: inherit", "font-weight: inherit"]);
  if (s.codeHighlight === false && target === "editor")
    rule(
      [...T.codeBlock, ...T.codeBlock.map((x) => `${x} .shiki`)],
      ["color: inherit", "--shiki-light: inherit", "--shiki-dark: inherit"],
    );

  // Tableaux
  const tb = s.table ?? {};
  const line = `0.75pt solid ${tb.borderColor ?? "#9b9a97"}`;
  if (tb.borders && tb.borders !== "default") {
    if (tb.borders === "all") rule(T.cells, [`border: ${line}`]);
    else if (tb.borders === "none") rule(T.cells, ["border: 0"]);
    else if (tb.borders === "outer") {
      rule(T.cells, ["border: 0"]);
      rule(T.table, [`border: ${line}`]);
    } else {
      // Filets horizontaux (à la manière des tableaux de publication) : haut, sous l'en-tête, bas.
      rule(T.cells, [
        "border-left: 0",
        "border-right: 0",
        `border-top: 0`,
        `border-bottom: ${line.replace("0.75pt", "0.5pt")}`,
      ]);
      rule(T.headCells, [`border-top: ${line.replace("0.75pt", "1pt")}`, `border-bottom: ${line}`]);
      rule(
        T.cells.map((x) => x.replace(/:is\(td, th\)$/, "tr:last-child > :is(td, th)")),
        [`border-bottom: ${line.replace("0.75pt", "1pt")}`],
      );
    }
  }
  if (tb.header === "bold") rule(T.headCells, ["font-weight: 700", "background: none"]);
  else if (tb.header === "shaded")
    // Gris très clair des en-têtes de tableau habituels (thème nautila), quelle que soit la couleur d'accent.
    rule(T.headCells, ["font-weight: 700", `background: ${target === "editor" ? "var(--color-panel, #f7f7f5)" : "#f7f7f5"}`]);
  else if (tb.header === "plain") rule(T.headCells, ["font-weight: inherit", "background: none"]);
  if (tb.stripes) rule(T.stripeRows, [`background: ${tint(tb.borderColor ?? "#787774", 0.08)}`]);
  if (tb.header || tb.stripes) rule(T.cells, ["-webkit-print-color-adjust: exact", "print-color-adjust: exact"]);
  // (BlockNote impose « width: auto !important » aux tableaux de l'éditeur)
  if (tb.width === "full") rule(T.autoTables, [target === "editor" ? "width: 100% !important" : "width: 100%"]);

  // Sommaire : niveaux retenus par défaut (un sommaire qui choisit ses niveaux garde les siens).
  const depth = s.toc?.depth;
  if (depth && depth < 6)
    rule(
      T.tocEntries.flatMap((x) => Array.from({ length: 6 - depth }, (_, k) => `${x}[data-level="${depth + k + 1}"]`)),
      ["display: none"],
    );

  // Titres de niveau 1 sur une nouvelle page (PDF ; les feuilles à l'écran le font dans Sheet.tsx).
  const h1Break = s.headings?.h1?.pageBreakBefore;
  if (target === "export" && h1Break === "always")
    rules.push(
      `@media print { ${scope} .page h2.h1:not(header + h2.h1) { break-before: page !important; page-break-before: always !important; } }`,
    );
  // "auto" : sans changer de page, le titre garde un espace au-dessus (les sauts sont choisis par printLayout.ts).
  if (target === "export" && h1Break === "auto") rule([".page h2.h1:not(.toc-title)"], ["margin-top: 2.2em"]);

  // Sommaire et en-têtes à l'écran
  if (s.textColor) rule(T.toc, [`color: ${s.textColor}`]);
  rule(T.band, [
    fonts.body && `font-family: ${fontStack(fonts.body)}`,
    s.bandSize && `font-size: ${s.bandSize}pt`,
    s.bandColor && `color: ${s.bandColor}`,
  ]);
  return rules.join("\n");
}

/** Typographie de l'en-tête et du pied dans le PDF (zones de marge de @page), comme bandCss des styles. */
export function docBandCss(style: DocStyle): string {
  const s = resolveDocStyle(style);
  const decl: string[] = [];
  if (s.fonts?.body) decl.push(`font-family: ${fontStack(s.fonts.body)};`);
  if (s.bandSize) decl.push(`font-size: ${s.bandSize}pt;`);
  if (s.bandColor) decl.push(`color: ${s.bandColor};`);
  return decl.join(" ");
}

/** En-tête et pied de page imposés par le style ; null s'il n'en définit aucun. */
export function docStyleBands(style: DocStyle): { header: Band; footer: Band } | null {
  const s = resolveDocStyle(style);
  if (!s.header && !s.footer) return null;
  const empty = { left: "", center: "", right: "" };
  return { header: s.header ?? empty, footer: s.footer ?? empty };
}

/** Description lisible (outils MCP, panneau) des valeurs possibles. */
export const DOC_STYLE_FONTS = Object.fromEntries(
  Object.entries(DOC_FONTS).map(([k, f]) => [k, `${f.label} (${f.kind}) : ${f.description}`]),
);

// ---------- Modifications partielles (IA, panneau) ----------

/** Modification du style : thème, valeurs à fusionner (null : tout revient au thème), premier numéro de page. */
export type DocStyleChange = {
  /** Thème (un nom inconnu de cette version, venu d'une version plus récente, est gardé tel quel). */
  theme?: DocTheme | string | null;
  style?: Record<string, unknown> | null;
};

/**
 * Applique une modification au document : le thème et les valeurs vont dans la carte `docstyle`,
 * les marges et le premier numéro de page dans les réglages de feuille (une seule valeur pour
 * l'écran, le PDF et les règles de marge).
 */
export function applyDocStyleChange(doc: Y.Doc, change: DocStyleChange) {
  doc.transact(() => {
    // Style tel qu'enregistré : ce que cette version ne connaît pas reste en place.
    const current = storedDocStyle(doc);
    let next: Record<string, unknown> = change.style === null ? {} : { ...current };
    delete next.theme;
    const patch = change.style ? { ...change.style } : null;
    const sheet = sheetMap(doc);
    if (patch) {
      if ("firstPageNumber" in patch) {
        const n = Number(patch.firstPageNumber);
        if (patch.firstPageNumber === null || n === 1) sheet.delete("firstNumber");
        else if (Number.isInteger(n)) sheet.set("firstNumber", Math.min(9999, Math.max(0, n)));
        delete patch.firstPageNumber;
      }
      if ("margins" in patch) {
        const m = patch.margins === null ? null : cleanDocStyle({ margins: patch.margins }).margins;
        if (m) sheet.set("margins", m);
        else if (patch.margins === null) sheet.delete("margins");
        delete patch.margins;
      }
      next = mergeStored(next, patch);
    }
    const theme = change.theme === undefined ? current.theme : (change.theme ?? undefined);
    writeDocStyle(doc, { ...next, ...(theme ? { theme } : {}) });
  });
}

/** Largeur du texte d'une feuille du document, en pixels (images en pourcentage). */
export function docContentWidth(doc: Y.Doc): number {
  const sheet = readSheetSettings(doc);
  const m = sheet.margins ?? resolveDocStyle(readDocStyle(doc)).margins ?? { left: 16, right: 16 };
  const width = sheet.layout === "a4-landscape" ? 297 : 210;
  return Math.round(((width - m.left - m.right) * 96) / 25.4);
}
