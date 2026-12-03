import { db } from "../db";
import { cleanBand, cssString, type Band } from "../export/printSettings";

/** Parties du texte qu'un style peut mettre en forme. */
export const STYLE_ELEMENTS = ["title", "h1", "h2", "h3", "body", "quote", "toc", "caption", "band"] as const;
export type StyleElement = (typeof STYLE_ELEMENTS)[number];

export type ElementStyle = {
  /** Couleur du texte, #rrggbb. */
  color?: string | null;
  /** Fond (titres et citations), #rrggbb. */
  background?: string | null;
  /** Clé de STYLE_FONTS. */
  font?: string | null;
  /** Taille en pixels. */
  size?: number | null;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  uppercase?: boolean;
  /** Alignement (légendes des images). */
  align?: TextAlign | null;
  /** Sommaire : pointillés jusqu'au numéro de page (feuilles A4 et PDF). Oui par défaut. */
  leaders?: boolean;
  /** Sommaire : numéros de page (feuilles A4 et PDF). Oui par défaut. */
  pages?: boolean;
};
export const TEXT_ALIGNS = ["left", "center", "right"] as const;
export type TextAlign = (typeof TEXT_ALIGNS)[number];
/** Numérotation d'un niveau de titre (valeurs de list-style-type). */
export const NUMBER_FORMATS = ["decimal", "upper-roman", "lower-roman", "upper-alpha", "lower-alpha"] as const;
export type NumberFormat = (typeof NUMBER_FORMATS)[number];
export type Numbering = {
  h1?: NumberFormat;
  h2?: NumberFormat;
  h3?: NumberFormat;
  /** Numéros imbriqués : « 1.2. » plutôt que « 2. » pour un titre 2. */
  nested?: boolean;
};

/** Fonds de page, à la manière d'un cahier. */
export const PAPER_PATTERNS = ["lined", "grid", "seyes", "dots"] as const;
export type PaperPattern = (typeof PAPER_PATTERNS)[number];
export type Paper = { pattern?: PaperPattern; color?: string };

/** Légendes numérotées des images : « Figure 1 : … ». */
export type Figures = { label: string };

export type StyleConfig = Partial<Record<StyleElement, ElementStyle>> & {
  numbering?: Numbering;
  paper?: Paper;
  figures?: Figures;
  /** En-tête et pied de page des feuilles et du PDF (remplacent ceux des réglages d'impression). */
  header?: Band;
  footer?: Band;
};

export type TextStyle = {
  id: string;
  name: string;
  config: StyleConfig;
  is_default: number;
  created_at: number;
  updated_at: number;
};

/** Polices proposées : uniquement des polices du système, rien n'est téléchargé. */
export const STYLE_FONTS: Record<string, string> = {
  sans: 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif',
  serif: 'Lyon-Text, Georgia, "Times New Roman", serif',
  mono: 'iawriter-mono, "SFMono-Regular", Menlo, Consolas, monospace',
  rounded:
    'ui-rounded, "SF Pro Rounded", "Hiragino Maru Gothic ProN", Quicksand, Comfortaa, Manjari, "Arial Rounded MT", Calibri, sans-serif',
  humanist: 'Seravek, "Gill Sans Nova", Ubuntu, Calibri, "DejaVu Sans", source-sans-pro, sans-serif',
  geometric: 'Avenir, Montserrat, Corbel, "URW Gothic", source-sans-pro, sans-serif',
  oldstyle: '"Iowan Old Style", "Palatino Linotype", "URW Palladio L", P052, serif',
  slab: 'Rockwell, "Rockwell Nova", "Roboto Slab", "DejaVu Serif", "Sitka Small", serif',
  handwritten: '"Segoe Print", "Bradley Hand", Chilanka, TSCu_Comic, casual, cursive',
  comic: '"Comic Sans MS", "Comic Neue", "Chalkboard SE", cursive',
  impact: 'Impact, Haettenschweiler, "Franklin Gothic Bold", Charcoal, "Arial Narrow Bold", sans-serif',
  helvetica: '"Helvetica Neue", Helvetica, Arial, "Liberation Sans", "Nimbus Sans", sans-serif',
  verdana: 'Verdana, "DejaVu Sans", Geneva, Tahoma, sans-serif',
};

/** Police choisie sur un morceau de texte : une clé de STYLE_FONTS, sinon rien. */
export const cleanFont = (value: unknown) =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(STYLE_FONTS, value) ? value : null;
/** Taille choisie sur un morceau de texte, en points (6 à 96, au demi-point). */
export const cleanFontSize = (value: unknown) => {
  const n = Number(value);
  return value !== "" && Number.isFinite(n) && n >= 6 && n <= 96 ? Math.round(n * 2) / 2 : null;
};

/** Modèles de départ proposés à la création d'un style. */
export const STYLE_PRESETS: Record<"colorful" | "elegant" | "notebook" | "blank", StyleConfig> = {
  colorful: {
    title: { color: "#1d4ed8" },
    h1: { color: "#2563eb", underline: true },
    h2: { color: "#9333ea" },
    h3: { color: "#0d9488" },
    quote: { color: "#b45309", background: "#fef3c7" },
  },
  elegant: {
    title: { font: "oldstyle" },
    h1: { font: "oldstyle", color: "#7c2d12", size: 32 },
    h2: { font: "oldstyle", color: "#9a3412", italic: true },
    h3: { font: "oldstyle", uppercase: true, size: 16 },
    body: { font: "oldstyle", size: 17 },
    quote: { italic: true, color: "#78716c" },
  },
  notebook: {
    title: { font: "handwritten", color: "#dc2626" },
    h1: { font: "handwritten", color: "#dc2626", underline: true },
    h2: { font: "handwritten", color: "#2563eb" },
    h3: { font: "handwritten", color: "#16a34a" },
    body: { font: "rounded" },
  },
  blank: {},
};

const HEX = /^#[0-9a-f]{6}$/i;

/** Couleur claire (luminance relative au-dessus de la moyenne) : un texte foncé s'y lit mieux. */
export function isLight(hex: string): boolean {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179;
}

/** Ne garde d'une configuration que les valeurs reconnues (elle vient aussi d'autres appareils). */
export function cleanConfig(raw: unknown): StyleConfig {
  const out: StyleConfig = {};
  if (!raw || typeof raw !== "object") return out;
  for (const el of STYLE_ELEMENTS) {
    const src = (raw as Record<string, unknown>)[el];
    if (!src || typeof src !== "object") continue;
    const s = src as Record<string, unknown>;
    const clean: ElementStyle = {};
    if (typeof s.color === "string" && HEX.test(s.color)) clean.color = s.color;
    if (typeof s.background === "string" && HEX.test(s.background)) clean.background = s.background;
    if (typeof s.font === "string" && s.font in STYLE_FONTS) clean.font = s.font;
    if (typeof s.size === "number" && Number.isFinite(s.size))
      clean.size = Math.min(96, Math.max(8, Math.round(s.size)));
    for (const flag of ["bold", "italic", "underline", "uppercase"] as const)
      if (typeof s[flag] === "boolean") clean[flag] = s[flag] as boolean;
    if (el === "caption" && TEXT_ALIGNS.includes(s.align as TextAlign)) clean.align = s.align as TextAlign;
    if (el === "toc") for (const flag of ["leaders", "pages"] as const) if (s[flag] === false) clean[flag] = false;
    if (Object.keys(clean).length > 0) out[el] = clean;
  }
  const r = raw as Record<string, unknown>;
  if (r.numbering && typeof r.numbering === "object") {
    const n = r.numbering as Record<string, unknown>;
    const numbering: Numbering = {};
    for (const level of ["h1", "h2", "h3"] as const)
      if (NUMBER_FORMATS.includes(n[level] as NumberFormat)) numbering[level] = n[level] as NumberFormat;
    if (n.nested === true) numbering.nested = true;
    if (numbering.h1 || numbering.h2 || numbering.h3) out.numbering = numbering;
  }
  if (r.paper && typeof r.paper === "object") {
    const p = r.paper as Record<string, unknown>;
    const paper: Paper = {};
    if (PAPER_PATTERNS.includes(p.pattern as PaperPattern)) paper.pattern = p.pattern as PaperPattern;
    if (typeof p.color === "string" && HEX.test(p.color)) paper.color = p.color;
    if (paper.pattern || paper.color) out.paper = paper;
  }
  if (r.figures && typeof r.figures === "object") {
    const label = (r.figures as Record<string, unknown>).label;
    out.figures = { label: typeof label === "string" ? label.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 40) : "" };
  }
  for (const band of ["header", "footer"] as const) {
    if (!r[band] || typeof r[band] !== "object") continue;
    const clean = cleanBand(r[band], { left: "", center: "", right: "" });
    if (clean.left || clean.center || clean.right) out[band] = clean;
  }
  return out;
}

/** En-tête et pied de page imposés par un style ; null s'il n'en définit aucun. */
export function styleBands(config: StyleConfig | undefined): { header: Band; footer: Band } | null {
  if (!config?.header && !config?.footer) return null;
  const empty = { left: "", center: "", right: "" };
  return { header: config.header ?? empty, footer: config.footer ?? empty };
}

/**
 * Où s'appliquent les réglages d'un style : chaque partie du texte, plus l'élément qui porte les
 * compteurs (titres et figures) et le fond de page. Une chaîne vide désigne l'élément de la portée.
 */
export type StyleTargets = {
  elements: Record<StyleElement, string[]>;
  /** Élément qui contient tout le texte : les compteurs y repartent de zéro. */
  root: string[];
  /** Élément qui reçoit le fond de page. */
  paper: string[];
  /** Éléments au fond opaque à rendre transparents pour laisser voir le fond de page. */
  paperClear: string[];
  /** Conteneur de l'éditeur : ses poignées et son texte par défaut suivent la couleur du fond de page. */
  paperUi: string[];
  /** Entrées du sommaire (avec un attribut data-level), numérotées comme les titres. */
  tocEntries: string[];
  /** Texte des titres, où s'insère leur numéro. */
  headings: Record<"h1" | "h2" | "h3", string[]>;
  /** Légendes des images. */
  captions: string[];
};

/** Texte d'une entrée du sommaire (le soulignement s'y applique, pas aux pointillés ni au numéro). */
const tocText = (entries: string[]) => entries.map((x) => `${x} .toc-text`);

/** Titre de niveau `n` dans BlockNote (le niveau 1 n'a pas d'attribut data-level). */
const bnHeading = (n: 1 | 2 | 3) =>
  n === 1
    ? [
        '.bn-editor .bn-block-content[data-content-type="heading"]:not([data-level])',
        '.bn-editor .bn-block-content[data-content-type="heading"][data-level="1"]',
      ]
    : [`.bn-editor .bn-block-content[data-content-type="heading"][data-level="${n}"]`];

/** Dans l'éditeur. */
export const EDITOR_SELECTORS: StyleTargets = {
  elements: {
    title: [".page-title"],
    h1: bnHeading(1),
    h2: bnHeading(2),
    h3: bnHeading(3),
    body: [".bn-editor"],
    quote: ['.bn-editor .bn-block-content[data-content-type="quote"] blockquote'],
    toc: [".bn-editor .toc button"],
    caption: ['.bn-editor [data-content-type="image"] .bn-file-caption'],
    band: [".sheet-band"],
  },
  root: [".bn-editor"],
  // Feuilles A4 : le fond va sur chaque feuille, pas sur la zone qui les entoure.
  paper: [":not(.sheet-mode)", ".sheet", ".sheet-mask"],
  paperClear: [".bn-container", ".bn-editor"],
  paperUi: [".bn-container[data-color-scheme]"],
  tocEntries: [".bn-editor .toc button"],
  headings: {
    h1: bnHeading(1).map((x) => `${x} > .bn-inline-content`),
    h2: bnHeading(2).map((x) => `${x} > .bn-inline-content`),
    h3: bnHeading(3).map((x) => `${x} > .bn-inline-content`),
  },
  captions: ['.bn-editor [data-content-type="image"] .bn-file-caption'],
};

/** Dans l'aperçu de la fenêtre des styles. */
export const PREVIEW_SELECTORS: StyleTargets = {
  elements: {
    title: [".sp-title"],
    h1: [".sp-h1"],
    h2: [".sp-h2"],
    h3: [".sp-h3"],
    body: [".sp-body"],
    quote: [".sp-quote"],
    toc: [".sp-toc > span"],
    caption: [".sp-caption"],
    band: [".sp-band"],
  },
  root: [".sp-body"],
  paper: [""],
  paperClear: [],
  paperUi: [],
  tocEntries: [".sp-toc > span"],
  headings: { h1: [".sp-h1"], h2: [".sp-h2"], h3: [".sp-h3"] },
  captions: [".sp-caption"],
};

/** Dans le document exporté (HTML autonome, impression et PDF ; voir src/export/html.ts). */
export const EXPORT_SELECTORS: StyleTargets = {
  elements: {
    title: [".page h1.title"],
    h1: [".page .h1"],
    h2: [".page .h2"],
    h3: [".page .h3"],
    body: [".page"],
    quote: [".page blockquote"],
    toc: [".page .toc a"],
    caption: [".page figure.image figcaption"],
    // Dans le PDF, l'en-tête et le pied sont dans les marges de la page : voir bandCss.
    band: [],
  },
  root: [".page"],
  paper: [".page"],
  paperClear: [],
  paperUi: [],
  tocEntries: [".page .toc a"],
  headings: { h1: [".page .h1"], h2: [".page .h2"], h3: [".page .h3"] },
  captions: [".page figure.image figcaption"],
};

/** Motifs des fonds de page : traits discrets, lisibles en thème clair comme sombre. */
const PAPER_CSS: Record<PaperPattern, { image: string[]; size: string[] }> = {
  lined: {
    image: ["linear-gradient(to bottom, transparent calc(100% - 1px), rgba(59, 130, 246, 0.3) 0)"],
    size: ["100% 8mm"],
  },
  grid: {
    image: [
      "linear-gradient(to bottom, rgba(59, 130, 246, 0.22) 1px, transparent 0)",
      "linear-gradient(to right, rgba(59, 130, 246, 0.22) 1px, transparent 0)",
    ],
    size: ["5mm 5mm", "5mm 5mm"],
  },
  seyes: {
    image: [
      "linear-gradient(to bottom, rgba(99, 102, 241, 0.42) 1px, transparent 0)",
      "linear-gradient(to bottom, rgba(99, 102, 241, 0.16) 1px, transparent 0)",
      "linear-gradient(to right, rgba(99, 102, 241, 0.22) 1px, transparent 0)",
    ],
    size: ["8mm 8mm", "2mm 2mm", "8mm 8mm"],
  },
  dots: {
    image: ["radial-gradient(circle at 1px 1px, rgba(120, 113, 108, 0.5) 1px, transparent 1.5px)"],
    size: ["5mm 5mm"],
  },
};

/** Conteneur des entrées du sommaire (et de la table des figures). */
const tocList = (entry: string) => entry.replace(/ (button|a|span)$/, "");

/**
 * Numéro d'un titre de niveau `n` selon la numérotation choisie ; null s'il n'est pas numéroté.
 * `counter` : préfixe des compteurs (ceux du sommaire sont distincts de ceux des titres).
 */
export function headingNumber(numbering: Numbering, n: 1 | 2 | 3, counter = "nt-h"): string | null {
  const own = numbering[`h${n}` as const];
  if (!own) return null;
  const parts: string[] = [];
  if (numbering.nested)
    for (let i = 1; i < n; i++) {
      const format = numbering[`h${i}` as "h1" | "h2"];
      if (format) parts.push(`counter(${counter}${i}, ${format}) "."`);
    }
  parts.push(`counter(${counter}${n}, ${own}) ". "`);
  return parts.join(" ");
}

/** BlockNote règle la taille des titres par la variable `--level` : elle est redéfinie avec la taille choisie. */
const isHeading = (el: StyleElement) => el === "h1" || el === "h2" || el === "h3";

/**
 * Feuille de style d'un style de texte, limitée à `scope` (un sélecteur de classe).
 * Toutes les valeurs passent par cleanConfig : rien d'autre que des couleurs, des tailles et des polices connues.
 */
export function styleCss(
  config: StyleConfig,
  scope: string,
  targets: StyleTargets = EDITOR_SELECTORS,
  /** Pour l'export, où la police de la page est écrite dans un attribut style. */
  important = false,
): string {
  const clean = cleanConfig(config);
  const rules: string[] = [];
  // « :… » se colle à la portée (pseudo-classe de l'élément lui-même) ; vide : la portée seule.
  const sel = (list: string[]) =>
    list.map((x) => (!x ? scope : x.startsWith(":") ? `${scope}${x}` : `${scope} ${x}`)).join(", ");
  const rule = (list: string[], decl: string[]) =>
    list.length > 0 &&
    rules.push(`${sel(list)} { ${decl.map((d) => (important ? `${d} !important` : d)).join("; ")}; }`);
  for (const el of STYLE_ELEMENTS) {
    const s = clean[el];
    if (!s) continue;
    const decl: string[] = [];
    if (s.color) decl.push(`color: ${s.color}`, ...(el === "quote" ? [`border-left-color: ${s.color}`] : []));
    if (s.background && el !== "body")
      decl.push(
        `background: ${s.background}`,
        "border-radius: 4px",
        el === "quote" ? "padding-right: 8px" : "padding-inline: 6px",
      );
    if (s.font) decl.push(`font-family: ${STYLE_FONTS[s.font]}`);
    if (s.size) decl.push(...(isHeading(el) ? [`--level: ${s.size}px`] : []), `font-size: ${s.size}px`);
    if (s.bold !== undefined) decl.push(`font-weight: ${s.bold ? 700 : 400}`);
    if (s.italic !== undefined) decl.push(`font-style: ${s.italic ? "italic" : "normal"}`);
    const underline = [
      "text-decoration: underline",
      "text-underline-offset: 0.18em",
      "text-decoration-thickness: 0.08em",
    ];
    if (s.underline && el !== "toc") decl.push(...underline);
    if (s.uppercase) decl.push("text-transform: uppercase", "letter-spacing: 0.03em");
    if (s.align) decl.push(`text-align: ${s.align}`);
    rule(targets.elements[el], decl);
    if (el === "toc") {
      // Soulignement du seul texte de l'entrée ; pointillés et numéros de page sur demande.
      if (s.underline !== undefined) rule(tocText(targets.elements.toc), s.underline ? underline : ["text-decoration: none"]);
      if (s.leaders === false) rule(targets.elements.toc.map((x) => `${x} .toc-leader`), ["visibility: hidden"]);
      if (s.pages === false)
        rule(
          targets.elements.toc.flatMap((x) => [`${x} .toc-leader`, `${x} .toc-page`]),
          ["display: none"],
        );
    }
  }

  // Compteurs des titres et des figures : remis à zéro au début du texte.
  const numbering = clean.numbering;
  // Les compteurs de l'éditeur (équations, notes) sont repris : un seul counter-reset s'applique.
  if (numbering || clean.figures) rule(targets.root, ["counter-reset: nt-h1 nt-h2 nt-h3 nt-fig equation nt-fn"]);
  if (numbering)
    for (const n of [1, 2, 3] as const) {
      const below = [2, 3].filter((m) => m > n).map((m) => `nt-h${m} 0`);
      // counter-set (et non counter-reset) : les titres sont dans des blocs imbriqués, une remise
      // à zéro créerait un nouveau compteur limité au bloc.
      rule(targets.elements[`h${n}`], [`counter-increment: nt-h${n}`, ...(below.length ? [`counter-set: ${below.join(" ")}`] : [])]);
      const content = headingNumber(numbering, n);
      if (content) rules.push(`${sel(targets.headings[`h${n}`].map((x) => `${x}::before`))} { content: ${content}; }`);
    }
  if (numbering) {
    // Le sommaire reprend les mêmes numéros, avec ses propres compteurs (il peut être placé n'importe
    // où). Des noms distincts : une remise à zéro de ceux des titres en créerait de nouveaux, que les
    // titres placés après le sommaire reprendraient (notamment dans le PDF découpé par Paged.js).
    rule(targets.tocEntries.map(tocList), [`counter-reset: nt-toc1 nt-toc2 nt-toc3${clean.figures ? " nt-lof" : ""}`]);
    for (const n of [1, 2, 3] as const) {
      const below = [2, 3].filter((m) => m > n).map((m) => `nt-toc${m} 0`);
      const entries = targets.tocEntries.map((x) => `${x}[data-level="${n}"]`);
      rule(entries, [`counter-increment: nt-toc${n}`, ...(below.length ? [`counter-set: ${below.join(" ")}`] : [])]);
      const content = headingNumber(numbering, n, "nt-toc");
      if (content) rules.push(`${sel(entries.map((x) => `${x}::before`))} { content: ${content}; }`);
    }
  }
  if (clean.figures) {
    rule(targets.captions, ["counter-increment: nt-fig"]);
    // Table des figures : mêmes numéros que sous les images, avec son propre compteur.
    if (!numbering) rule(targets.tocEntries.map(tocList), ["counter-reset: nt-lof"]);
    const entries = targets.tocEntries.map((x) => `${x}[data-figure]`);
    rule(entries, ["counter-increment: nt-lof"]);
    const lofLabel = clean.figures.label.trim();
    rules.push(
      `${sel(entries.map((x) => `${x}::before`))} { content: ${lofLabel ? `${cssString(lofLabel)} " " ` : ""}counter(nt-lof) " : "; }`,
    );
    const label = clean.figures.label.trim();
    rules.push(
      `${sel(targets.captions.map((x) => `${x}::before`))} { content: ${label ? `${cssString(label)} " " ` : ""}counter(nt-fig) " : "; font-weight: 600; }`,
    );
  }
  if (clean.paper) {
    const decl: string[] = [];
    if (clean.paper.color) decl.push(`background-color: ${clean.paper.color}`);
    if (clean.paper.pattern) {
      const p = PAPER_CSS[clean.paper.pattern];
      decl.push(`background-image: ${p.image.join(", ")}`, `background-size: ${p.size.join(", ")}`);
    }
    decl.push("-webkit-print-color-adjust: exact", "print-color-adjust: exact");
    rule(targets.paper, decl);
    if (targets.paperClear.length) rule(targets.paperClear, ["background: transparent"]);
    // Papier clair en thème sombre (ou l'inverse) : poignées des blocs et texte par défaut lisibles.
    if (clean.paper.color && targets.paperUi.length) {
      const ink = isLight(clean.paper.color) ? "55 53 47" : "255 255 255";
      rule(targets.paperUi, [
        `--bn-colors-side-menu: rgb(${ink} / 0.6)`,
        `--bn-colors-editor-text: rgb(${ink} / ${ink === "55 53 47" ? 1 : 0.9})`,
      ]);
      rule(
        targets.paperUi.map((x) => `${x} .bn-side-menu`),
        [`--bn-colors-hovered-background: rgb(${ink} / 0.08)`],
      );
    }
  }
  return rules.join("\n");
}

/**
 * Typographie de l'en-tête et du pied de page dans le PDF (zones de marge de @page, qu'aucun
 * sélecteur n'atteint) : déclarations ajoutées à celles de printCss.
 */
export function bandCss(config: StyleConfig | undefined): string {
  const s = cleanConfig(config ?? {}).band;
  if (!s) return "";
  const decl: string[] = [];
  if (s.font) decl.push(`font-family: ${STYLE_FONTS[s.font]}`);
  if (s.size) decl.push(`font-size: ${s.size}px`);
  if (s.color) decl.push(`color: ${s.color}`);
  if (s.bold !== undefined) decl.push(`font-weight: ${s.bold ? 700 : 400}`);
  if (s.italic !== undefined) decl.push(`font-style: ${s.italic ? "italic" : "normal"}`);
  if (s.underline) decl.push("text-decoration: underline");
  if (s.uppercase) decl.push("text-transform: uppercase", "letter-spacing: 0.03em");
  return decl.map((d) => `${d};`).join(" ");
}

/** Classe CSS sûre pour un style. */
export const styleScope = (id: string) => `ts-${id.replace(/[^a-z0-9-]/gi, "")}`;

type Row = Omit<TextStyle, "config"> & { config: string };

export async function listStyles(): Promise<TextStyle[]> {
  const rows = await db().all<Row>(
    "SELECT id, name, config, is_default, created_at, updated_at FROM styles ORDER BY created_at",
  );
  return rows.map((r) => {
    let config: StyleConfig = {};
    try {
      config = cleanConfig(JSON.parse(r.config));
    } catch {
      /* configuration illisible : style vide */
    }
    return { ...r, config };
  });
}

/** Fichier de styles à partager : un ou plusieurs styles, nom et réglages (sans identifiant). */
const STYLE_FILE = "nautila-styles";

export function stylesToFile(styles: { name: string; config: StyleConfig }[]): string {
  return JSON.stringify(
    { format: STYLE_FILE, version: 1, styles: styles.map((s) => ({ name: s.name, config: cleanConfig(s.config) })) },
    null,
    2,
  );
}

/**
 * Styles lus dans un fichier partagé (le sien ou celui de quelqu'un d'autre) : seules les valeurs
 * reconnues sont gardées, comme pour une synchronisation. Erreur si le fichier n'est pas un fichier de styles.
 */
export function stylesFromFile(text: string): { name: string; config: StyleConfig }[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("not a style file");
  }
  const file = raw as { format?: unknown; styles?: unknown };
  if (!file || file.format !== STYLE_FILE || !Array.isArray(file.styles)) throw new Error("not a style file");
  return file.styles
    .slice(0, 100)
    .filter((s): s is { name?: unknown; config?: unknown } => !!s && typeof s === "object")
    .map((s) => ({
      name:
        (typeof s.name === "string" ? s.name.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 80) : "") || "Style",
      config: cleanConfig(s.config),
    }));
}

export async function createStyle(name: string, config: StyleConfig): Promise<string> {
  const id = crypto.randomUUID();
  const now = Date.now();
  await db().run("INSERT INTO styles (id, name, config, is_default, created_at, updated_at) VALUES (?,?,?,0,?,?)", [
    id,
    name,
    JSON.stringify(cleanConfig(config)),
    now,
    now,
  ]);
  return id;
}

export async function updateStyle(id: string, patch: { name?: string; config?: StyleConfig }) {
  const sets: string[] = [];
  const params: (string | number)[] = [];
  if (patch.name !== undefined) {
    sets.push("name = ?");
    params.push(patch.name);
  }
  if (patch.config !== undefined) {
    sets.push("config = ?");
    params.push(JSON.stringify(cleanConfig(patch.config)));
  }
  if (sets.length === 0) return;
  await db().run(`UPDATE styles SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`, [...params, Date.now(), id]);
}

/** Un seul style par défaut à la fois ; null : aucun. */
export async function setDefaultStyle(id: string | null) {
  const now = Date.now();
  await db().batch([
    { sql: "UPDATE styles SET is_default = 0, updated_at = ? WHERE is_default = 1 AND id IS NOT ?", params: [now, id] },
    ...(id
      ? [{ sql: "UPDATE styles SET is_default = 1, updated_at = ? WHERE id = ? AND is_default = 0", params: [now, id] }]
      : []),
  ]);
}

/** Supprime un style ; les pages qui l'utilisaient reviennent au style par défaut. */
export async function deleteStyle(id: string) {
  await db().batch([
    { sql: "DELETE FROM styles WHERE id = ?", params: [id] },
    { sql: "UPDATE pages SET style_id = NULL, updated_at = ? WHERE style_id = ?", params: [Date.now(), id] },
  ]);
}

/** Style effectif d'une page : le sien, sinon celui par défaut ; « none » n'en applique aucun. */
export function pageStyle(styleId: string | null, styles: TextStyle[]): TextStyle | null {
  if (styleId === "none") return null;
  if (styleId) {
    const own = styles.find((s) => s.id === styleId);
    if (own) return own;
  }
  return styles.find((s) => s.is_default) ?? null;
}
