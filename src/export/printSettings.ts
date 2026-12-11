/**
 * Réglages de l'impression et de l'enregistrement en PDF : format du papier, orientation, marges,
 * taille du texte, contenu affiché, en-tête et pied de page. Synchronisés entre les appareils.
 */

import { getSetting, setSetting } from "../data/settings";

export const PAPER_FORMATS = {
  A4: [210, 297],
  A5: [148, 210],
  A3: [297, 420],
  letter: [215.9, 279.4],
  legal: [215.9, 355.6],
} as const;
export type PaperFormat = keyof typeof PAPER_FORMATS;

export type Margins = { top: number; right: number; bottom: number; left: number };
export const MARGIN_PRESETS = {
  normal: { top: 18, right: 16, bottom: 20, left: 16 },
  narrow: { top: 10, right: 10, bottom: 12, left: 10 },
  wide: { top: 25, right: 25, bottom: 25, left: 25 },
} as const satisfies Record<string, Margins>;

/** Trois zones (gauche, centre, droite) d'un en-tête ou d'un pied de page. */
export type Band = { left: string; center: string; right: string };

export type PrintSettings = {
  format: PaperFormat;
  orientation: "portrait" | "landscape";
  /** En millimètres. */
  margins: Margins;
  /** Taille du texte en points ; null : taille habituelle (11,5 pt, 10 pt en petit texte). */
  fontSize: number | null;
  header: Band;
  footer: Band;
  /** En-tête et pied de page aussi sur la première page. */
  bandsOnFirstPage: boolean;
  showTitle: boolean;
  showIcon: boolean;
  showCover: boolean;
  showTags: boolean;
  /** Couleurs de fond (surlignages, encadrés, couverture). */
  backgrounds: boolean;
  /** Style de texte de la page (couleurs et polices des titres…). */
  applyStyle: boolean;
  /** Nouvelle page avant chaque titre de niveau 1 (sauf le premier). */
  breakBeforeH1: boolean;
};

export const DEFAULT_PRINT: PrintSettings = {
  format: "A4",
  orientation: "portrait",
  margins: { ...MARGIN_PRESETS.normal },
  fontSize: null,
  header: { left: "", center: "", right: "" },
  footer: { left: "", center: "{page} / {pages}", right: "" },
  bandsOnFirstPage: true,
  showTitle: true,
  showIcon: true,
  showCover: true,
  showTags: true,
  backgrounds: true,
  applyStyle: true,
  breakBeforeH1: false,
};

/** Variables des en-têtes et pieds de page (le nom français ou anglais). */
export const BAND_VARIABLES = ["titre", "chemin", "date", "page", "pages"] as const;
const ALIASES: Record<string, (typeof BAND_VARIABLES)[number]> = {
  titre: "titre",
  title: "titre",
  chemin: "chemin",
  path: "chemin",
  date: "date",
  page: "page",
  pages: "pages",
};

const LEGACY_KEY = "nautila.print";
const MAX_BAND = 200;

const num = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
const text = (v: unknown) => (typeof v === "string" ? v.slice(0, MAX_BAND) : "");

export function cleanBand(v: unknown, fallback: Band): Band {
  if (!v || typeof v !== "object") return { ...fallback };
  const b = v as Record<string, unknown>;
  return { left: text(b.left), center: text(b.center), right: text(b.right) };
}

/** Réglages lus d'une source quelconque : toute valeur inconnue reprend sa valeur par défaut. */
export function cleanPrintSettings(raw: unknown): PrintSettings {
  const d = DEFAULT_PRINT;
  if (!raw || typeof raw !== "object") return structuredClone(d);
  const r = raw as Record<string, unknown>;
  const m = (r.margins && typeof r.margins === "object" ? r.margins : {}) as Record<string, unknown>;
  return {
    format: typeof r.format === "string" && r.format in PAPER_FORMATS ? (r.format as PaperFormat) : d.format,
    orientation: r.orientation === "landscape" ? "landscape" : "portrait",
    margins: {
      top: num(m.top, 0, 60, d.margins.top),
      right: num(m.right, 0, 60, d.margins.right),
      bottom: num(m.bottom, 0, 60, d.margins.bottom),
      left: num(m.left, 0, 60, d.margins.left),
    },
    fontSize: r.fontSize === null || r.fontSize === undefined ? null : num(r.fontSize, 6, 24, 11.5),
    header: cleanBand(r.header, d.header),
    footer: cleanBand(r.footer, d.footer),
    bandsOnFirstPage: bool(r.bandsOnFirstPage, d.bandsOnFirstPage),
    showTitle: bool(r.showTitle, d.showTitle),
    showIcon: bool(r.showIcon, d.showIcon),
    showCover: bool(r.showCover, d.showCover),
    showTags: bool(r.showTags, d.showTags),
    backgrounds: bool(r.backgrounds, d.backgrounds),
    applyStyle: bool(r.applyStyle, d.applyStyle),
    breakBeforeH1: bool(r.breakBeforeH1, d.breakBeforeH1),
  };
}

/** Clé du réglage synchronisé (table settings, voir src/data/settings.ts). */
export const PRINT_SETTING = "print";

/** Réglages des versions précédentes, gardés dans ce seul navigateur ; repris une fois puis effacés. */
function legacySettings(): PrintSettings | null {
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    return raw ? cleanPrintSettings(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}
function dropLegacy() {
  try {
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* rien à effacer */
  }
}

let cache: PrintSettings | null = null;

/** Derniers réglages connus, pour afficher la fenêtre tout de suite (la base répond ensuite). */
export function cachedPrintSettings(): PrintSettings {
  return structuredClone(cache ?? legacySettings() ?? DEFAULT_PRINT);
}

/** Réglages enregistrés, communs à tous les appareils synchronisés. */
export async function loadPrintSettings(): Promise<PrintSettings> {
  const stored = await getSetting(PRINT_SETTING);
  let settings: PrintSettings;
  if (stored !== undefined) settings = cleanPrintSettings(stored);
  else {
    const old = legacySettings();
    settings = old ?? structuredClone(DEFAULT_PRINT);
    if (old) await setSetting(PRINT_SETTING, old);
  }
  dropLegacy();
  cache = settings;
  return structuredClone(settings);
}

export async function savePrintSettings(settings: PrintSettings): Promise<void> {
  const clean = cleanPrintSettings(settings);
  cache = clean;
  await setSetting(PRINT_SETTING, clean);
}

export type BandContext = { title: string; path: string; date: string };
type Part = { text: string } | { counter: "page" | "pages" };

/** Découpe un texte d'en-tête en morceaux fixes et compteurs de pages. */
export function bandParts(template: string, ctx: BandContext): Part[] {
  const parts: Part[] = [];
  let buffer = "";
  const re = /\{(\w+)\}/g;
  let last = 0;
  for (let m = re.exec(template); m; m = re.exec(template)) {
    buffer += template.slice(last, m.index);
    last = m.index + m[0].length;
    const v = ALIASES[m[1].toLowerCase()];
    if (v === "page" || v === "pages") {
      if (buffer) parts.push({ text: buffer });
      buffer = "";
      parts.push({ counter: v });
    } else if (v === "titre") buffer += ctx.title;
    else if (v === "chemin") buffer += ctx.path;
    else if (v === "date") buffer += ctx.date;
    else buffer += m[0];
  }
  buffer += template.slice(last);
  if (buffer) parts.push({ text: buffer });
  return parts;
}

/** Texte d'aperçu d'un en-tête (compteurs remplacés par des exemples). */
export function bandPreview(template: string, ctx: BandContext, page = 1, pages = 3): string {
  return bandParts(template, ctx)
    .map((p) => ("text" in p ? p.text : String(p.counter === "page" ? page : pages)))
    .join("");
}

/**
 * Chaîne CSS sûre : guillemets et barres obliques échappés, sauts de ligne retirés, `<` codé pour
 * qu'un « </style> » saisi ne ferme pas la feuille de style, et accolades codées (voir pageRules).
 */
export const cssString = (s: string) =>
  `"${s
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/</g, "\\3c ")
    .replace(/\{/g, "\\7b ")
    .replace(/\}/g, "\\7d ")}"`;

/**
 * Valeur de la propriété `content` d'une zone de marge ; null si la zone est vide. `lastPage` :
 * numéro de la dernière page quand il est connu (pages de garde non comptées, premier numéro choisi),
 * écrit tel quel à la place de {pages}.
 */
export function bandContent(
  template: string,
  ctx: BandContext,
  lastPage?: number,
  typeset: (text: string) => string = (text) => text,
): string | null {
  const parts = bandParts(template.trim(), ctx);
  if (parts.length === 0) return null;
  return parts
    .map((p) =>
      "text" in p
        ? cssString(typeset(p.text))
        : p.counter === "pages" && lastPage !== undefined
          ? cssString(String(lastPage))
          : `counter(${p.counter})`,
    )
    .join(" ");
}

/** Mise en page propre au document (style du document, pages de garde). */
export type PrintExtras = {
  /** Pages de garde au début du document : ni en-tête, ni pied, ni numéro, non comptées. */
  coverPages?: number;
  /** En-tête et pied aussi sur les pages de garde. */
  bandsOnCover?: boolean;
  /** Numéro de la dernière page, s'il est connu (sinon le nombre de pages). */
  lastPage?: number;
  /** Typographie du texte de l'en-tête et du pied (espaces insécables du français). */
  typeset?: (text: string) => string;
};

const BOXES = [
  ["header", "left", "top-left"],
  ["header", "center", "top-center"],
  ["header", "right", "top-right"],
  ["footer", "left", "bottom-left"],
  ["footer", "center", "bottom-center"],
  ["footer", "right", "bottom-right"],
] as const;

const BAND_FONT = `-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Helvetica, Arial, sans-serif`;

/**
 * Feuille de style d'impression correspondant aux réglages (ajoutée après celle de l'export).
 * Les six zones de marge sont toujours définies, vides au besoin : Chrome et Edge n'impriment alors
 * pas leur propre en-tête (date, adresse du document), qui n'a pas de sens pour une note.
 */
export function printCss(
  s: PrintSettings,
  ctx: BandContext,
  firstNumber = 1,
  /** Typographie de l'en-tête et du pied venue du style de la page (voir bandCss), déjà vérifiée. */
  bandStyle = "",
  extras: PrintExtras = {},
): string {
  const m = s.margins;
  const boxes = BOXES.map(([band, side, box]) => {
    const content = bandContent(s[band][side], ctx, extras.lastPage, extras.typeset);
    if (!content) return `  @${box} { content: ""; }`;
    const align = side === "left" ? "left" : side === "right" ? "right" : "center";
    const pad = band === "header" ? "bottom" : "top";
    return `  @${box} { content: ${content}; font-family: ${BAND_FONT}; font-size: 8.5pt; color: #787774; text-align: ${align}; vertical-align: ${pad === "bottom" ? "bottom" : "top"}; padding-${pad}: 3mm;${bandStyle ? ` ${bandStyle}` : ""} }`;
  });
  const rules = [
    `@page { size: ${s.format} ${s.orientation}; margin: ${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm;\n${boxes.join("\n")}\n}`,
  ];
  // Sections d'une feuille A4 (page paysage au milieu d'un document en portrait, ou l'inverse) :
  // après la règle générale, sinon Chrome garde la taille de celle-ci.
  rules.push("@page nt-land { size: A4 landscape; }", "@page nt-port { size: A4 portrait; }");
  if (!s.bandsOnFirstPage)
    rules.push(`@page :first { ${BOXES.map(([, , box]) => `@${box} { content: ""; }`).join(" ")} }`);
  // Pages de garde : page nommée sans en-tête ni pied, de la hauteur de la zone de texte (contenu
  // centré). Elles ne comptent pas : la première page numérotée porte le premier numéro choisi.
  const covers = Math.max(0, Math.floor(extras.coverPages ?? 0));
  const [pw, ph] = PAPER_FORMATS[s.format] ?? PAPER_FORMATS.A4;
  const height = (s.orientation === "landscape" ? pw : ph) - m.top - m.bottom - 2;
  rules.push(`@media print { .nt-cover { height: ${Math.max(20, height)}mm !important; } }`);
  if (!extras.bandsOnCover)
    rules.push(`@page nt-cover { ${BOXES.map(([, , box]) => `@${box} { content: ""; }`).join(" ")} }`);
  // Premier numéro de page choisi (page de garde numérotée 0, chapitre qui commence plus loin…).
  const start = firstNumber - covers;
  if (Number.isInteger(firstNumber) && firstNumber >= 0 && start !== 1)
    rules.push(`@page :first { counter-increment: page ${start}; }`);
  const print: string[] = [];
  if (s.fontSize) print.push(`html body .page, html body .page.small { font-size: ${s.fontSize}pt; }`);
  if (!s.showTitle) print.push(".page h1.title { display: none; }");
  // Le document commence par sa page de garde : le titre de la page n'y ajoute pas une feuille.
  if (covers) print.push(".page > header { display: none; }");
  if (!s.showIcon) print.push(".page-icon { display: none; }");
  if (!s.showCover) print.push(".cover { display: none; } .has-cover .page-icon { margin-top: 0; }");
  if (!s.showTags) print.push(".tags { display: none; }");
  if (!s.backgrounds)
    print.push(
      ".page *, .cover { -webkit-print-color-adjust: economy !important; print-color-adjust: economy !important; }",
    );
  if (s.breakBeforeH1) print.push(".page h2.h1 ~ h2.h1 { break-before: page; page-break-before: always; }");
  if (print.length) rules.push(`@media print {\n  ${print.join("\n  ")}\n}`);
  return rules.join("\n");
}
