/**
 * Dessin libre par-dessus le texte (stylo, surligneur, flèches, formes). Les traits sont gardés dans le
 * document Yjs de la page, à côté du contenu : ils se synchronisent et suivent l'historique comme lui.
 *
 * Chaque trait est accroché au bloc de premier niveau près duquel il commence ; ses points sont
 * relatifs au coin supérieur gauche de ce bloc. Quand le texte au-dessus change, ou que le bloc
 * passe sur une autre feuille, le trait le suit.
 */
import type * as Y from "yjs";

export const INK_SHAPES = ["line", "rect", "ellipse", "triangle"] as const;
export type InkShape = (typeof INK_SHAPES)[number];
export const INK_TOOLS = ["pen", "highlighter", "arrow", ...INK_SHAPES] as const;
export type InkTool = (typeof INK_TOOLS)[number];

/** Forme géométrique : deux points seulement, le départ et l'arrivée du geste (coins opposés). */
export const isShape = (tool: InkTool): tool is InkShape => (INK_SHAPES as readonly string[]).includes(tool);

export type InkStroke = {
  id: string;
  /** Bloc de premier niveau auquel le trait est accroché. */
  block: string;
  tool: InkTool;
  color: string;
  width: number;
  /** x0, y0, x1, y1… en pixels, relatifs au coin du bloc. */
  points: number[];
};

export const INK_COLORS = ["#e03e3e", "#2f6fdf", "#0f7b6c", "#37352f", "#f5c518"] as const;
/** Nuancier complet (bouton « Plus de couleurs » de la barre de dessin), en plus d'une couleur au choix. */
// prettier-ignore
export const INK_PALETTE = [
  "#000000", "#37352f", "#787774", "#c7c6c4", "#ffffff",
  "#7f1d1d", "#e03e3e", "#f43f5e", "#ec4899", "#f9a8d4",
  "#9a3412", "#f97316", "#f59e0b", "#f5c518", "#fde68a",
  "#365314", "#84cc16", "#22c55e", "#0f7b6c", "#14b8a6",
  "#1e3a8a", "#2f6fdf", "#06b6d4", "#6366f1", "#9333ea",
] as const;
export const INK_WIDTH: Record<InkTool, number> = {
  pen: 2.5,
  highlighter: 14,
  arrow: 2.5,
  line: 2.5,
  rect: 2.5,
  ellipse: 2.5,
  triangle: 2.5,
};

const HEX = /^#[0-9a-f]{6}$/i;
const MAX_POINTS = 4000;

/** Traits de la page, dans son document Yjs. */
export const inkArray = (doc: Y.Doc) => doc.getArray<InkStroke>("ink");

/** Trait lu depuis le document (il peut venir d'un autre appareil) : rien d'invalide n'est dessiné. */
export function cleanStroke(raw: unknown): InkStroke | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.block !== "string" || !r.block) return null;
  if (!INK_TOOLS.includes(r.tool as InkTool)) return null;
  if (!Array.isArray(r.points) || r.points.length < 2 || r.points.length % 2) return null;
  const shape = isShape(r.tool as InkTool);
  if (shape && r.points.length < 4) return null;
  // Une forme ne garde que ses deux coins.
  const kept = shape ? [...r.points.slice(0, 2), ...r.points.slice(-2)] : r.points.slice(0, MAX_POINTS * 2);
  const points = kept.map(Number);
  if (points.some((v) => !Number.isFinite(v))) return null;
  const width = Number(r.width);
  return {
    id: r.id,
    block: r.block,
    tool: r.tool as InkTool,
    color: typeof r.color === "string" && HEX.test(r.color) ? r.color : INK_COLORS[0],
    width: Number.isFinite(width) && width > 0 ? Math.min(width, 40) : INK_WIDTH[r.tool as InkTool],
    points,
  };
}

const round = (v: number) => Math.round(v * 10) / 10;

/** Points d'un tracé à main levée : arrondis, sans ceux qui ne s'écartent presque pas du précédent. */
export function simplify(points: number[], minStep = 1.5): number[] {
  if (points.length < 4) return points.map(round);
  const out = [round(points[0]), round(points[1])];
  for (let i = 2; i < points.length; i += 2) {
    const last = out.length - 2;
    const isEnd = i === points.length - 2;
    if (!isEnd && Math.hypot(points[i] - out[last], points[i + 1] - out[last + 1]) < minStep) continue;
    out.push(round(points[i]), round(points[i + 1]));
  }
  return out;
}

const fmt = (v: number) => String(Math.round(v * 10) / 10);

/** Chemin SVG lissé (courbes passant par le milieu des segments). */
export function strokePath(points: number[]): string {
  const n = points.length / 2;
  if (n === 0) return "";
  const x = (i: number) => points[i * 2];
  const y = (i: number) => points[i * 2 + 1];
  // Un seul point (un clic) : un trait minuscule, rendu comme un point par les extrémités arrondies.
  if (n === 1) return `M${fmt(x(0))} ${fmt(y(0))}l0.01 0`;
  if (n === 2) return `M${fmt(x(0))} ${fmt(y(0))}L${fmt(x(1))} ${fmt(y(1))}`;
  let d = `M${fmt(x(0))} ${fmt(y(0))}`;
  for (let i = 1; i < n - 1; i++)
    d += `Q${fmt(x(i))} ${fmt(y(i))} ${fmt((x(i) + x(i + 1)) / 2)} ${fmt((y(i) + y(i + 1)) / 2)}`;
  return `${d}L${fmt(x(n - 1))} ${fmt(y(n - 1))}`;
}

/**
 * Coin d'arrivée d'une forme tracée avec Maj : carré, cercle, triangle équilatéral, ou trait
 * horizontal, vertical ou à 45°.
 */
export function constrainShape(tool: InkShape, x0: number, y0: number, x1: number, y1: number): [number, number] {
  const dx = x1 - x0;
  const dy = y1 - y0;
  if (tool === "line") {
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const len = Math.hypot(dx, dy);
    return [x0 + len * Math.cos(angle), y0 + len * Math.sin(angle)];
  }
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  const height = tool === "triangle" ? (side * Math.sqrt(3)) / 2 : side;
  return [x0 + side * (Math.sign(dx) || 1), y0 + height * (Math.sign(dy) || 1)];
}

/** Sommets d'une forme (le contour fermé revient au premier). L'ellipse est approchée par un polygone. */
export function shapeOutline(tool: InkShape, points: number[]): number[] {
  const [x0, y0, x1, y1] = points;
  switch (tool) {
    case "line":
      return [x0, y0, x1, y1];
    case "rect":
      return [x0, y0, x1, y0, x1, y1, x0, y1, x0, y0];
    case "triangle":
      // Pointe au milieu du bord de départ : elle suit le sens du geste (vers le bas, pointe en haut).
      return [(x0 + x1) / 2, y0, x1, y1, x0, y1, (x0 + x1) / 2, y0];
    case "ellipse": {
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      const rx = Math.abs(x1 - x0) / 2;
      const ry = Math.abs(y1 - y0) / 2;
      const out: number[] = [];
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        out.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
      }
      return out;
    }
  }
}

/** Chemin SVG d'une forme : polygone net, arcs pour l'ellipse. */
export function shapePath(tool: InkShape, points: number[]): string {
  if (points.length < 4) return "";
  if (tool === "ellipse") {
    const [x0, y0, x1, y1] = points;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const rx = Math.abs(x1 - x0) / 2;
    const ry = Math.abs(y1 - y0) / 2;
    if (!rx || !ry) return `M${fmt(x0)} ${fmt(y0)}L${fmt(x1)} ${fmt(y1)}`;
    const arc = (x: number) => `A${fmt(rx)} ${fmt(ry)} 0 1 0 ${fmt(x)} ${fmt(cy)}`;
    return `M${fmt(cx - rx)} ${fmt(cy)}${arc(cx + rx)}${arc(cx - rx)}Z`;
  }
  const o = shapeOutline(tool, points);
  let d = `M${fmt(o[0])} ${fmt(o[1])}`;
  for (let i = 2; i < o.length; i += 2) d += `L${fmt(o[i])} ${fmt(o[i + 1])}`;
  return tool === "line" ? d : `${d}Z`;
}

/** Chemin SVG d'un trait, quel que soit l'outil. */
export const inkPath = (s: Pick<InkStroke, "tool" | "points">) =>
  isShape(s.tool) ? shapePath(s.tool, s.points) : strokePath(s.points);

/** Pointe d'une flèche, au dernier point, dans la direction du dernier segment. */
export function arrowHead(points: number[], width: number): string {
  const n = points.length / 2;
  if (n < 2) return "";
  const [x0, y0, x1, y1] = points.slice(-4);
  const angle = Math.atan2(y1 - y0, x1 - x0);
  const size = 6 + width * 2.5;
  const wing = (a: number) => `${fmt(x1 - size * Math.cos(angle + a))} ${fmt(y1 - size * Math.sin(angle + a))}`;
  return `M${wing(0.45)}L${fmt(x1)} ${fmt(y1)}L${wing(-0.45)}`;
}

/** Distance d'un point au segment [a, b]. */
function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Le point (relatif au bloc du trait) touche-t-il le trait, à `radius` près ? */
export function hitStroke(stroke: InkStroke, x: number, y: number, radius: number): boolean {
  const p = isShape(stroke.tool) ? shapeOutline(stroke.tool, stroke.points) : stroke.points;
  const reach = radius + stroke.width / 2;
  if (p.length === 2) return Math.hypot(x - p[0], y - p[1]) <= reach;
  for (let i = 0; i + 3 < p.length; i += 2)
    if (segmentDistance(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) <= reach) return true;
  return false;
}

/** Bloc le plus proche d'un point : celui qui le contient, sinon le plus près (en 2D, feuilles côte à côte). */
export function nearestBlock<T extends { x: number; y: number; width: number; height: number }>(
  blocks: Iterable<[string, T]>,
  x: number,
  y: number,
): [string, T] | null {
  let best: [string, T] | null = null;
  let bestDistance = Infinity;
  for (const entry of blocks) {
    const r = entry[1];
    const dx = Math.max(r.x - x, 0, x - (r.x + r.width));
    const dy = Math.max(r.y - y, 0, y - (r.y + r.height));
    const d = Math.hypot(dx, dy);
    if (d < bestDistance) {
      bestDistance = d;
      best = entry;
    }
  }
  return best;
}

/** Attributs SVG d'un trait (couleur et épaisseur déjà vérifiées par cleanStroke). */
export function strokeAttrs(s: InkStroke) {
  return {
    stroke: s.color,
    strokeWidth: s.width,
    opacity: s.tool === "highlighter" ? 0.35 : 1,
  };
}

/** Traits regroupés par bloc, pour l'export. */
export function inkByBlock(strokes: unknown[]): Map<string, InkStroke[]> {
  const out = new Map<string, InkStroke[]>();
  for (const raw of strokes) {
    const s = cleanStroke(raw);
    if (!s) continue;
    const list = out.get(s.block) ?? [];
    list.push(s);
    out.set(s.block, list);
  }
  return out;
}

/** Dessin d'un bloc dans l'export : un SVG posé sur le coin du bloc, qui déborde librement. */
export function inkSvg(strokes: InkStroke[]): string {
  const paths = strokes
    .map((s) => {
      const a = strokeAttrs(s);
      const common = `fill="none" stroke="${a.stroke}" stroke-width="${fmt(a.strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"${a.opacity < 1 ? ` opacity="${a.opacity}"` : ""}`;
      const head = s.tool === "arrow" ? `<path d="${arrowHead(s.points, s.width)}" ${common}/>` : "";
      return `<path d="${inkPath(s)}" ${common}/>${head}`;
    })
    .join("");
  return paths
    ? `<div class="ink"><svg xmlns="http://www.w3.org/2000/svg" width="1" height="1">${paths}</svg></div>`
    : "";
}
