/**
 * Mise en page des feuilles A4 : le contenu reste un seul flux (un seul éditeur), et chaque bloc de
 * premier niveau est déplacé (transform) vers la feuille où il tombe. Rien n'est écrit dans le
 * document : seule une feuille de style change, d'après la position naturelle des blocs.
 */

/** Pixels CSS par millimètre (96 ppp). */
export const MM = 96 / 25.4;
/** Espace entre deux feuilles, en pixels. */
export const SHEET_GAP = 28;

export type SheetGeometry = {
  /** Taille de la feuille, en pixels. */
  width: number;
  height: number;
  margins: { top: number; right: number; bottom: number; left: number };
  /** Feuilles par rangée : 1 (les unes sous les autres) ou 2 (côte à côte). */
  columns: 1 | 2;
};

/** Bloc de premier niveau à sa position naturelle (sans déplacement), relative au début du flux. */
export type FlowBlock = { id: string; top: number; height: number };
export type Move = { id: string; dx: number; dy: number };

/** Coin supérieur gauche de la feuille `k`, relatif au coin de la première. */
export function sheetOrigin(k: number, g: SheetGeometry) {
  return { x: (k % g.columns) * (g.width + SHEET_GAP), y: Math.floor(k / g.columns) * (g.height + SHEET_GAP) };
}

/** Taille de la zone qui contient toutes les feuilles. */
export function stageSize(pages: number, g: SheetGeometry) {
  const rows = Math.ceil(pages / g.columns);
  const cols = Math.min(g.columns, pages);
  return { width: cols * g.width + (cols - 1) * SHEET_GAP, height: rows * g.height + (rows - 1) * SHEET_GAP };
}

/**
 * Blocs qui se chevauchent verticalement (une image flottante et les paragraphes qui l'entourent) :
 * ils changent de feuille ensemble, comme un seul bloc.
 */
function groups(blocks: FlowBlock[]): { ids: string[]; top: number; height: number }[] {
  const out: { ids: string[]; top: number; height: number }[] = [];
  for (const b of blocks) {
    const last = out[out.length - 1];
    // 1 px de tolérance : arrondis et marges fusionnées.
    if (last && b.top < last.top + last.height - 1) {
      last.ids.push(b.id);
      last.height = Math.max(last.height, b.top + b.height - last.top);
    } else out.push({ ids: [b.id], top: b.top, height: b.height });
  }
  return out;
}

/**
 * Répartit les blocs sur les feuilles : un bloc qui dépasserait le bas de la zone de texte passe en
 * haut de la feuille suivante (sans l'espace qui le précédait). Un bloc plus haut qu'une feuille
 * entière reste où il commence et déborde ; le suivant reprend après lui.
 * Le flux commence au coin de la zone de texte de la première feuille.
 */
export function paginate(blocks: FlowBlock[], g: SheetGeometry): { pages: number; moves: Move[] } {
  const contentH = g.height - g.margins.top - g.margins.bottom;
  const deadZone = g.margins.bottom + SHEET_GAP + g.margins.top;
  const moves: Move[] = [];
  let page = 0;
  /** Écart entre la position naturelle d'un bloc et sa position sur la feuille courante. */
  let shift = 0;
  for (const b of groups(blocks)) {
    let y = Math.max(0, b.top - shift);
    if (y + b.height > contentH && y > 0) {
      page++;
      y = 0;
    }
    shift = b.top - y;
    const origin = sheetOrigin(page, g);
    const dx = Math.round(origin.x);
    const dy = Math.round(origin.y + y - b.top);
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) for (const id of b.ids) moves.push({ id, dx, dy });
    // Débordement d'un bloc trop haut : la suite reprend sur la feuille où il se termine.
    let bottom = y + b.height;
    while (bottom > contentH) {
      const rest = bottom - contentH - deadZone;
      page++;
      shift += contentH + deadZone + Math.min(0, rest);
      bottom = Math.max(0, rest);
    }
  }
  return { pages: page + 1, moves };
}

/** Feuille de style des déplacements (identifiants de blocs filtrés : rien d'autre ne peut s'y glisser). */
export function movesCss(scope: string, moves: Move[]): string {
  return moves
    .map((m) => {
      const id = m.id.replace(/[^a-zA-Z0-9_-]/g, "");
      return id ? `${scope} .bn-block-outer[data-id="${id}"] { transform: translate(${m.dx}px, ${m.dy}px); }` : "";
    })
    .filter(Boolean)
    .join("\n");
}
