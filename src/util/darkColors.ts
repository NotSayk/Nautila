/**
 * Couleurs choisies pour le papier (style du document, styles de texte) affichées en thème sombre :
 * un texte noir ou foncé deviendrait illisible sur le fond sombre de l'éditeur. Les couleurs gardent
 * leur teinte, mais leur clarté est inversée quand elles manquent de contraste ; les fonds clairs
 * (citation sur fond jaune…) deviennent foncés. Le PDF et l'impression gardent les vraies couleurs.
 */

/** Fond des pages en thème sombre (--color-bg). */
const DARK_BG: [number, number, number] = [25, 25, 25];
/** Clarté du texte par défaut en thème sombre (proche de --color-ink). */
const MAX_INK_LIGHTNESS = 0.87;

type RGB = [number, number, number];

const parseHex = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
const toHex = (rgb: RGB) =>
  `#${rgb
    .map((c) =>
      Math.round(Math.min(255, Math.max(0, c)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

function luminance([r, g, b]: RGB): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

const contrast = (a: RGB, b: RGB) => {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
};

function toHsl([r, g, b]: RGB): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h / 6, s, l];
}

function toRgb([h, s, l]: [number, number, number]): RGB {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

/** Couleur d'un texte ou d'un filet, lisible sur le fond sombre (inchangée si elle l'est déjà). */
export function darkInk(hex: string): string {
  const rgb = parseHex(hex);
  if (contrast(rgb, DARK_BG) >= 4.5) return hex.toLowerCase();
  const [h, s, l] = toHsl(rgb);
  let light = Math.min(MAX_INK_LIGHTNESS, Math.max(1 - l, l));
  while (light < 0.97 && contrast(toRgb([h, s, light]), DARK_BG) < 4.5) light += 0.02;
  return toHex(toRgb([h, s, light]));
}

/** Couleur d'un fond : un fond clair devient un fond foncé de même teinte (le texte y redevient clair). */
export function darkFill(hex: string): string {
  const rgb = parseHex(hex);
  if (luminance(rgb) <= 0.18) return hex.toLowerCase();
  const [h, s, l] = toHsl(rgb);
  return toHex(toRgb([h, s * 0.6, Math.min(0.3, Math.max(0.14, 1 - l))]));
}

const BACKGROUND = /^(background|background-color)$/;

/** Valeur d'une déclaration CSS, couleurs adaptées au thème sombre. */
function darkValue(prop: string, value: string): string {
  const fill = BACKGROUND.test(prop);
  return value
    .replace(/#[0-9a-fA-F]{6}\b/g, (hex) => (fill ? darkFill(hex) : darkInk(hex)))
    .replace(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/g, (_m, r, g, b, a) => {
      // Teinte légère (fond de code, lignes zébrées) : tirée de la couleur du texte, adaptée comme elle.
      const base = toHex([Number(r), Number(g), Number(b)]);
      const mapped = parseHex(Number(a) < 0.5 || !fill ? darkInk(base) : darkFill(base));
      return `rgba(${mapped.join(", ")}, ${a})`;
    });
}

/**
 * Variante sombre d'une feuille de style limitée à `scope` : mêmes règles, sous `.dark`, avec les
 * couleurs adaptées. Seules les règles qui portent une couleur sont gardées.
 */
export function darkCss(css: string, scope: string): string {
  if (!css) return "";
  const out: string[] = [];
  // Règles simples « sélecteurs { déclarations } » (les feuilles de l'éditeur n'en ont pas d'autres).
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1].trim();
    if (!selectors.includes(scope) || selectors.startsWith("@")) continue;
    const decls = m[2]
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean)
      .flatMap((d) => {
        const i = d.indexOf(":");
        if (i < 0) return [];
        const prop = d.slice(0, i).trim();
        const value = d.slice(i + 1).trim();
        return /#[0-9a-fA-F]{6}\b|rgba\(/.test(value) ? [`${prop}: ${darkValue(prop, value)}`] : [];
      });
    if (!decls.length) continue;
    out.push(`${selectors.split(scope).join(`.dark ${scope}`)} { ${decls.join("; ")}; }`);
  }
  return out.join("\n");
}
