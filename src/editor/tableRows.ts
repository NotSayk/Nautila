/**
 * Hauteur des lignes d'un tableau, gardée dans la propriété `rowHeights` du bloc : des nombres de
 * pixels séparés par des virgules, une valeur vide pour une ligne à sa hauteur naturelle.
 */

/** Plus petite hauteur qu'on peut donner à une ligne en la tirant. */
export const MIN_ROW_HEIGHT = 24;
const MAX_ROW_HEIGHT = 2000;

export function parseRowHeights(value: unknown): (number | null)[] {
  if (typeof value !== "string" || !value) return [];
  return value.split(",").map((x) => {
    const n = Math.round(Number(x));
    return x.trim() && Number.isFinite(n) && n > 0 ? Math.min(MAX_ROW_HEIGHT, n) : null;
  });
}

/** Valeur de la propriété, sans les lignes à leur hauteur naturelle en fin de liste. */
export function formatRowHeights(heights: (number | null)[]): string {
  const out = heights.map((h) => (h && h > 0 ? String(Math.round(h)) : ""));
  while (out.length && !out[out.length - 1]) out.pop();
  return out.join(",");
}

/** Hauteur `height` (ou naturelle si null) donnée à la ligne `index`. */
export function setRowHeight(value: unknown, index: number, height: number | null): string {
  const heights = parseRowHeights(value);
  while (heights.length <= index) heights.push(null);
  heights[index] = height === null ? null : Math.max(MIN_ROW_HEIGHT, Math.min(MAX_ROW_HEIGHT, height));
  return formatRowHeights(heights);
}

/** Identifiant de bloc sûr dans un sélecteur CSS. */
const safeId = (id: string) => id.replace(/[^\w-]/g, "");

/**
 * Règles CSS des hauteurs de lignes, une par ligne réglée. La hauteur d'une cellule de tableau
 * est une hauteur minimale : le texte plus long l'agrandit toujours.
 */
export function rowHeightCss(tables: { id: string; rowHeights?: unknown }[], scope = ""): string {
  const rules: string[] = [];
  for (const { id, rowHeights } of tables)
    parseRowHeights(rowHeights).forEach((h, i) => {
      if (h)
        rules.push(
          `${scope}.bn-block-outer[data-id="${safeId(id)}"] > .bn-block > .bn-block-content[data-content-type="table"] tr:nth-child(${i + 1}) > :is(td, th) { height: ${h}px; }`,
        );
    });
  return rules.join("\n");
}

/* --- Choix de la taille d'un nouveau tableau (voir TableSizePicker.tsx) --- */

/** Grille affichée au départ ; elle s'agrandit quand on atteint son bord, jusqu'à MAX_TABLE_SIZE. */
const START = { rows: 8, cols: 10 };
export const MAX_TABLE_SIZE = 20;

/** Lignes d'un tableau vide de la taille choisie. */
export function emptyRows(rows: number, cols: number) {
  return Array.from({ length: rows }, () => ({ cells: Array.from({ length: cols }, () => "") }));
}

/** Taille visible de la grille : une case de plus que la sélection, sans descendre sous START. */
export function gridSize(size: { rows: number; cols: number }) {
  return {
    rows: Math.min(MAX_TABLE_SIZE, Math.max(START.rows, size.rows + 1)),
    cols: Math.min(MAX_TABLE_SIZE, Math.max(START.cols, size.cols + 1)),
  };
}
