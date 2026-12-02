import { db } from "../db";

/** Parties du texte qu'un style peut mettre en forme. */
export const STYLE_ELEMENTS = ["title", "h1", "h2", "h3", "body", "quote"] as const;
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
};
export type StyleConfig = Partial<Record<StyleElement, ElementStyle>>;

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
    if (Object.keys(clean).length > 0) out[el] = clean;
  }
  return out;
}

/** Sélecteurs CSS de chaque partie, dans l'éditeur. */
const EDITOR_SELECTORS: Record<StyleElement, string[]> = {
  title: [".page-title"],
  // Le niveau 1 est la valeur par défaut : BlockNote n'écrit alors pas d'attribut data-level.
  h1: [
    '.bn-editor .bn-block-content[data-content-type="heading"]:not([data-level])',
    '.bn-editor .bn-block-content[data-content-type="heading"][data-level="1"]',
  ],
  h2: ['.bn-editor .bn-block-content[data-content-type="heading"][data-level="2"]'],
  h3: ['.bn-editor .bn-block-content[data-content-type="heading"][data-level="3"]'],
  body: [".bn-editor"],
  quote: ['.bn-editor .bn-block-content[data-content-type="quote"] blockquote'],
};

/** Sélecteurs de l'aperçu de la fenêtre des styles. */
export const PREVIEW_SELECTORS: Record<StyleElement, string[]> = {
  title: [".sp-title"],
  h1: [".sp-h1"],
  h2: [".sp-h2"],
  h3: [".sp-h3"],
  body: [".sp-body"],
  quote: [".sp-quote"],
};

/** Sélecteurs du document exporté (HTML autonome, impression et PDF ; voir src/export/html.ts). */
export const EXPORT_SELECTORS: Record<StyleElement, string[]> = {
  title: [".page h1.title"],
  h1: [".page .h1"],
  h2: [".page .h2"],
  h3: [".page .h3"],
  body: [".page"],
  quote: [".page blockquote"],
};

/** BlockNote règle la taille des titres par la variable `--level` : elle est redéfinie avec la taille choisie. */
const isHeading = (el: StyleElement) => el === "h1" || el === "h2" || el === "h3";

/**
 * Feuille de style d'un style de texte, limitée à `scope` (un sélecteur de classe).
 * Toutes les valeurs passent par cleanConfig : rien d'autre que des couleurs, des tailles et des polices connues.
 */
export function styleCss(
  config: StyleConfig,
  scope: string,
  selectors = EDITOR_SELECTORS,
  /** Pour l'export, où la police de la page est écrite dans un attribut style. */
  important = false,
): string {
  const clean = cleanConfig(config);
  const rules: string[] = [];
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
    if (s.underline)
      decl.push("text-decoration: underline", "text-underline-offset: 0.18em", "text-decoration-thickness: 0.08em");
    if (s.uppercase) decl.push("text-transform: uppercase", "letter-spacing: 0.03em");
    if (decl.length === 0) continue;
    const sel = selectors[el].map((x) => `${scope} ${x}`).join(", ");
    rules.push(`${sel} { ${decl.map((d) => (important ? `${d} !important` : d)).join("; ")}; }`);
  }
  return rules.join("\n");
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
