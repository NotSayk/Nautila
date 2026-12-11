/**
 * Mise en page mesurée du PDF, pour ce que le CSS d'impression ne sait pas faire seul :
 *
 * - « nouvelle page avant chaque titre de niveau 1 » en mode "auto" (style headings.h1.pageBreakBefore) :
 *   le titre ne change de page que si la page en cours est remplie à plus de AUTO_BREAK_FILL ;
 * - images « ajuster » (<!-- image: …, ajuster 70% -->) : réduites, jusqu'à leur largeur minimale,
 *   pour tenir dans la place qui reste en bas de la page ;
 * - images « flottantes » (<!-- image: …, flottante -->) : quand elles ne tiennent pas, les paragraphes
 *   et listes qui les suivent remplissent d'abord le bas de la page, l'image vient juste après.
 *
 * Le document exporté (html.ts) est disposé dans un cadre caché, à la largeur du texte de la feuille et
 * avec ses règles d'impression : on y mesure chaque bloc (hauteur, lignes où il peut être coupé, titres
 * à garder avec la suite…). `planLayout`, fonction pure, refait le découpage en pages du navigateur à
 * partir de ces mesures et en tire les décisions ; elles sont écrites dans le document (classe de saut
 * de page, largeur d'image, ordre des blocs), que le navigateur imprime ensuite comme d'habitude.
 *
 * Rien de cela n'est fait quand aucune de ces options n'est utilisée : voir `needsPrintLayout`.
 *
 * Une correction s'applique en revanche toujours : un paragraphe (ou élément de liste) de trois lignes ne
 * peut pas respecter à la fois orphans: 2 et widows: 2 s'il est coupé ; il devrait alors passer entier à
 * la page suivante, mais Chromium le coupe en laissant une ligne seule en haut de page. Ces paragraphes
 * reçoivent la classe `nt-lines3` (break-inside: avoid, voir html.ts), sans effet sur ceux qui tiennent
 * dans leur page : le rendu ne change que là où une ligne serait restée seule.
 */
import { AUTO_BREAK_FILL } from "../editor/docStyle";
import { CODE_LINES } from "./leadIn";
import { PAPER_FORMATS, type PrintSettings } from "./printSettings";

/** Pixels CSS par millimètre (96 ppp). */
const MM = 96 / 25.4;

export type FlowKind =
  /** Titre (h1…h6 du contenu). */
  | "heading"
  /** Paragraphe ou liste : ce qu'une image flottante peut laisser passer devant elle. */
  | "text"
  | "table"
  | "figure"
  /** Saut de page (bloc sans hauteur, la suite commence sur une nouvelle page). */
  | "break"
  /** Section à part (paysage, deux colonnes) : non mesurée, sur ses propres pages. */
  | "opaque"
  | "block";

/** Bloc du document mesuré (pixels, à sa place naturelle, sans découpage). */
export type FlowItem = {
  kind: FlowKind;
  /** Haut du bloc (bord) dans le flux naturel. */
  top: number;
  height: number;
  marginTop: number;
  marginBottom: number;
  /** Positions (depuis le haut du bloc, croissantes) où le navigateur peut couper le bloc. */
  cuts?: number[];
  /** Début qui doit tenir sous un titre gardé avec lui (deux lignes, en-tête et lignes d'un tableau) ; sinon le bloc entier. */
  firstPart?: number;
  /** À garder avec le bloc suivant (titre, intertitre). */
  keepWithNext?: boolean;
  /** Commence une nouvelle page (saut forcé du CSS). */
  breakBefore?: boolean;
  /** La suite commence sur une nouvelle page (page de garde). */
  breakAfter?: boolean;
  /** Titre de niveau 1 en mode "auto". */
  autoBreak?: boolean;
  /** Image à réduire si besoin : largeur minimale, largeur et hauteur actuelles de l'image (sans légende). */
  fit?: { min: number; width: number; image: number };
  /** Image flottante. */
  defer?: boolean;
};

export type LayoutPlan = {
  /** Blocs (indices) qui commencent une nouvelle page. */
  breakBefore: number[];
  /** Nouvelle largeur (px) de l'image des blocs réduits. */
  widths: Record<number, number>;
  /** Images flottantes déplacées après le bloc `after`. */
  moves: { index: number; after: number }[];
  /** Page (à partir de 0) et position du haut de chaque bloc placé, dans l'ordre final. */
  placed: { index: number; page: number; y: number }[];
};

/** Marge sous laquelle un bloc est considéré comme tenant dans la page (arrondis des mesures). */
const EPSILON = 0.5;
/** Place laissée sous une image réduite pour tenir en bas de page. */
const FIT_SLACK = 4;

/**
 * Découpage en pages de `items` (zone de texte de `pageHeight` px), comme le fait le navigateur :
 * un bloc qui ne tient pas passe en haut de la page suivante (sans sa marge, sauf après un saut
 * forcé), ou y est coupé s'il peut l'être ; un titre emmène le début de ce qui le suit. En chemin, les
 * décisions des options (titres "auto", images ajustées ou flottantes).
 */
export function planLayout(items: FlowItem[], pageHeight: number, fill = AUTO_BREAK_FILL): LayoutPlan {
  const H = pageHeight;
  const plan: LayoutPlan = { breakBefore: [], widths: {}, moves: [], placed: [] };
  const order = items.map((_, i) => i);
  const heights = items.map((b) => b.height);
  const deferred = new Set<number>();
  const forcedBreaks = new Set<number>();

  type State = { page: number; y: number; empty: boolean; forced: boolean; prev: number | null; pending: boolean };
  let s: State = { page: 0, y: 0, empty: true, forced: true, prev: null, pending: false };

  const newPage = (st: State, forced: boolean) => {
    st.page++;
    st.y = 0;
    st.empty = true;
    st.forced = forced;
  };
  /** Espace entre le bloc précédent (dans l'ordre final) et `i` : naturel s'ils se suivent, sinon les marges. */
  const gapBefore = (st: State, i: number) => {
    if (st.empty) return st.forced ? items[i].marginTop : 0;
    const p = st.prev;
    if (p === null) return items[i].marginTop;
    if (p === i - 1) return Math.max(0, items[i].top - (items[p].top + items[p].height));
    return Math.max(items[p].marginBottom, items[i].marginTop);
  };
  /** Hauteur d'une image ajustée à la largeur `width`. */
  const fittedHeight = (i: number, width: number) => {
    const f = items[i].fit!;
    return items[i].height - f.image + (f.image * width) / f.width;
  };
  /** Ce qui doit tenir avec le bloc : lui-même, et le début de ce qu'il garde avec lui. */
  const first = (i: number) => {
    const b = items[i];
    if (b.fit && b.fit.min < b.fit.width) return Math.min(heights[i], fittedHeight(i, b.fit.min));
    return Math.min(heights[i], b.firstPart ?? (b.cuts?.length ? b.cuts[0] : heights[i]));
  };
  const keepNeed = (pos: number) => {
    let need = heights[order[pos]];
    for (let k = pos; items[order[k]].keepWithNext && k + 1 < order.length; k++) {
      const next = order[k + 1];
      const b = items[next];
      if (b.kind === "break" || b.kind === "opaque" || b.breakBefore) break;
      const gap =
        next === order[k] + 1 ? Math.max(0, b.top - (items[order[k]].top + items[order[k]].height)) : b.marginTop;
      need += gap + (b.keepWithNext ? heights[next] : first(next));
      if (!b.keepWithNext) break;
    }
    return need;
  };
  /** Dernière coupure du bloc `i` (après `from`) qui laisse tenir le morceau posé en `at`. */
  const cutAt = (i: number, from: number, at: number) => {
    const cuts = (items[i].cuts ?? []).filter((c) => c > from + EPSILON && at + (c - from) <= H + EPSILON);
    return cuts.length ? cuts[cuts.length - 1] : null;
  };
  /** Pose le bloc `i` en `at` sur la page en cours (coupé sur les pages suivantes au besoin). */
  const put = (st: State, i: number, at: number, record: boolean) => {
    if (record) plan.placed.push({ index: i, page: st.page, y: at });
    let start = at;
    let from = 0;
    const h = heights[i];
    while (start + (h - from) > H + EPSILON) {
      const c = cutAt(i, from, start);
      if (c === null) break;
      newPage(st, false);
      start = 0;
      from = c;
    }
    st.y = start + (h - from);
    st.empty = false;
    st.prev = i;
    if (items[i].breakAfter) st.pending = true;
  };

  for (let pos = 0; pos < order.length; pos++) {
    const i = order[pos];
    const b = items[i];
    if (b.kind === "break") {
      if (!s.empty) s.pending = true;
      continue;
    }
    if (b.kind === "opaque") {
      // Section sur ses propres pages : la suite reprend sur une nouvelle page.
      if (!s.empty) newPage(s, true);
      plan.placed.push({ index: i, page: s.page, y: 0 });
      s.y = H;
      s.empty = false;
      s.pending = true;
      s.prev = null;
      continue;
    }
    const forced = s.pending || !!b.breakBefore || forcedBreaks.has(i);
    s.pending = false;
    if (forced) {
      if (!s.empty) newPage(s, true);
      else s.forced = true;
    } else if (b.autoBreak && !s.empty && s.y > fill * H) {
      // Titre de niveau 1 "auto" : la page est déjà bien remplie, il commence la suivante.
      forcedBreaks.add(i);
      plan.breakBefore.push(i);
      newPage(s, true);
    }
    let at = s.y + gapBefore(s, i);
    const need = keepNeed(pos);
    const splittable = !!b.cuts?.length && !b.keepWithNext;

    if (!s.empty && at + need > H + EPSILON) {
      // Coupé ici s'il le peut ; image réduite si elle le peut ; image flottante devancée par le texte ;
      // sinon tout entier en haut de la page suivante.
      if (splittable && cutAt(i, 0, at) !== null) {
        put(s, i, at, true);
        continue;
      }
      if (b.fit && !b.keepWithNext) {
        const width = widthToFit(i, H - at);
        if (width !== null) {
          heights[i] = fittedHeight(i, width);
          plan.widths[i] = width;
          put(s, i, at, true);
          continue;
        }
      }
      if (b.defer && !deferred.has(i)) {
        const k = textBefore(pos);
        if (k > pos) {
          // Les blocs de texte pos+1…k passent devant l'image.
          deferred.add(i);
          plan.moves.push({ index: i, after: order[k] });
          order.splice(pos, 1);
          order.splice(k, 0, i);
          pos--;
          continue;
        }
      }
      newPage(s, false);
      at = 0;
    }
    // En haut d'une page, une image plus haute que la page est réduite pour y tenir.
    if (s.empty && b.fit && heights[i] > H + EPSILON) {
      const width = widthToFit(i, H - at);
      if (width !== null) {
        heights[i] = fittedHeight(i, width);
        plan.widths[i] = width;
      }
    }
    put(s, i, at, true);
  }
  return plan;

  /** Largeur (px) à laquelle l'image `i` tient en `room` px ; null sous sa largeur minimale. */
  function widthToFit(i: number, room: number): number | null {
    const f = items[i].fit!;
    const caption = items[i].height - f.image;
    // (quelques pixels de marge : les mesures à l'écran et l'impression peuvent différer d'un arrondi)
    const width = Math.floor(((room - caption - FIT_SLACK) / f.image) * f.width);
    if (width >= f.width) return null;
    return width >= f.min ? width : null;
  }

  /**
   * Image flottante en `pos` qui ne tient pas : position (dans `order`) du dernier paragraphe ou liste
   * qui la suit et commence encore sur la page en cours ; `pos` s'il n'y en a pas.
   */
  function textBefore(pos: number): number {
    const st: State = { ...s };
    let last = pos;
    for (let k = pos + 1; k < order.length; k++) {
      const j = order[k];
      const b = items[j];
      if (b.kind !== "text" || b.keepWithNext || b.breakBefore) break;
      const page = st.page;
      const at = st.y + gapBefore(st, j);
      if (at + first(j) > H + EPSILON && cutAt(j, 0, at) === null) break;
      put(st, j, at, false);
      last = k;
      if (st.page !== page) break;
    }
    return last;
  }
}

// ---------- Mesure dans le navigateur ----------

/** Vrai si le document utilise une option qui demande la mise en page mesurée. */
export function needsPrintLayout(html: string, autoH1: boolean): boolean {
  return autoH1 || /<figure[^>]* data-(fit|defer)[=\s>]/.test(html);
}

/** Zone de texte d'une page imprimée (px) selon les réglages. */
export function textArea(print: Pick<PrintSettings, "format" | "orientation" | "margins">) {
  const [w, h] = PAPER_FORMATS[print.format] ?? PAPER_FORMATS.A4;
  const [pw, ph] = print.orientation === "landscape" ? [h, w] : [w, h];
  const m = print.margins;
  return { width: (pw - m.left - m.right) * MM, height: (ph - m.top - m.bottom) * MM };
}

/**
 * Coupures permises d'un bloc fait de lignes (lignes de texte, lignes d'un tableau) dont `tops` donne le
 * haut : au moins `keep` lignes de chaque côté.
 */
export function cutPoints(tops: number[], keep: number): number[] {
  return tops.filter((_, k) => k >= keep && tops.length - k >= keep);
}

/** Classe des paragraphes de trois lignes, à ne pas couper (voir l'en-tête). */
export const THREE_LINES = "nt-lines3";

/** Marque les paragraphes et éléments de liste de trois lignes exactement ; renvoie leur nombre. */
export function markThreeLines(doc: Document): number {
  let count = 0;
  for (const el of doc.querySelectorAll<HTMLElement>(".page p, .page li")) {
    if (el.closest(".nt-cols, .columns, td, th, nav, .nt-cover")) continue;
    if (el.tagName === "LI" && el.querySelector("ul, ol, p, pre, table, figure")) continue;
    const top = el.getBoundingClientRect().top;
    if (lineTops(el, top).length !== 3) continue;
    el.classList.add(THREE_LINES);
    count++;
  }
  return count;
}

const TEXT_TAGS = new Set(["P", "UL", "OL"]);
const LINE_TAGS = new Set(["P", "UL", "OL", "BLOCKQUOTE", "PRE", "DETAILS", "DIV", "SECTION"]);

/** Hauts des lignes de texte d'un élément (relatifs à `top`), sans doublons. */
function lineTops(el: Element, top: number): number[] {
  const doc = el.ownerDocument;
  const range = doc.createRange();
  const tops: number[] = [];
  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent?.trim()) continue;
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (r.height < 1) continue;
      const t = r.top - top;
      if (!tops.some((x) => Math.abs(x - t) < r.height / 2)) tops.push(t);
    }
  }
  return tops.sort((a, b) => a - b);
}

/** Mesure les blocs du document affiché dans `doc` (règles d'impression actives). */
export function measureFlow(
  doc: Document,
  options: { autoH1: boolean; textWidth: number },
): { elements: HTMLElement[]; items: FlowItem[] } {
  const root = doc.querySelector(".page");
  if (!root) return { elements: [], items: [] };
  // (le cadre a sa propre fenêtre : instanceof HTMLElement y serait faux)
  const elements = [...root.children] as HTMLElement[];
  const base = root.getBoundingClientRect().top;
  const view = doc.defaultView!;
  const items: FlowItem[] = [];
  const kept: HTMLElement[] = [];
  for (const el of elements) {
    const cs = view.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    if (cs.display === "none") continue;
    const isBreak = el.classList.contains("page-break");
    if (!isBreak && rect.height < 0.5 && !el.classList.contains("nt-space")) continue;
    const forcedBefore = /^(page|always|left|right)$/.test(cs.breakBefore);
    const forcedAfter = /^(page|always|left|right)$/.test(cs.breakAfter);
    const item: FlowItem = {
      kind: "block",
      top: rect.top - base,
      height: rect.height,
      marginTop: parseFloat(cs.marginTop) || 0,
      marginBottom: parseFloat(cs.marginBottom) || 0,
      ...(forcedBefore ? { breakBefore: true } : {}),
      ...(forcedAfter ? { breakAfter: true } : {}),
      ...(/^avoid/.test(cs.breakAfter) ? { keepWithNext: true } : {}),
    };
    const unbreakable = /^avoid/.test(cs.breakInside);
    if (isBreak) item.kind = "break";
    else if (el.tagName === "SECTION" && el.classList.contains("nt-section")) item.kind = "opaque";
    else if (/^H[2-6]$/.test(el.tagName)) {
      item.kind = "heading";
      if (options.autoH1 && el.classList.contains("h1") && !el.classList.contains("toc-title")) item.autoBreak = true;
    } else if (el.classList.contains("table") || el.tagName === "TABLE") {
      item.kind = "table";
      const table = el.tagName === "TABLE" ? (el as HTMLTableElement) : el.querySelector("table");
      const rows = table?.tBodies[0] ? [...table.tBodies[0].rows] : [];
      const tops = rows.map((r) => r.getBoundingClientRect().top - rect.top);
      // Deux lignes de données au moins de chaque côté d'une coupure (voir html.ts).
      if (!unbreakable) item.cuts = cutPoints(tops, 2);
      if (rows.length > 2) item.firstPart = tops[2];
    } else if (el.tagName === "FIGURE") {
      item.kind = "figure";
      const img = el.querySelector("img");
      const fit = Number(el.dataset.fit);
      if (img && fit > 0) {
        const r = img.getBoundingClientRect();
        if (r.width > 0 && r.height > 0)
          item.fit = { min: Math.min(r.width, (fit / 100) * options.textWidth), width: r.width, image: r.height };
      }
      if (el.hasAttribute("data-defer")) item.defer = true;
    } else if (!unbreakable && LINE_TAGS.has(el.tagName)) {
      const lines = lineTops(el, rect.top);
      // Deux lignes au moins de chaque côté (orphans et widows), trois pour le code (html.ts).
      const keep = el.tagName === "PRE" ? CODE_LINES : 2;
      const cuts = cutPoints(lines, keep);
      if (cuts.length) item.cuts = cuts;
      if (lines.length > keep) item.firstPart = lines[keep];
    }
    // Paragraphe ou liste (coupable ou non) : ce qu'une image flottante peut laisser passer devant elle.
    if (item.kind === "block" && TEXT_TAGS.has(el.tagName) && !el.classList.contains("lead")) item.kind = "text";
    kept.push(el);
    items.push(item);
  }
  return { elements: kept, items };
}

/** Écrit les décisions dans le document mesuré. */
export function applyPlan(elements: HTMLElement[], plan: LayoutPlan) {
  for (const i of plan.breakBefore) elements[i]?.classList.add("nt-break-before");
  for (const [i, width] of Object.entries(plan.widths)) {
    const img = elements[Number(i)]?.querySelector("img");
    if (img) {
      img.style.width = `${Math.round(width)}px`;
      img.style.height = "auto";
    }
  }
  for (const { index, after } of plan.moves) {
    const el = elements[index];
    const anchor = elements[after];
    if (el && anchor) anchor.after(el);
  }
}

/** Attend images et polices (quelques secondes au plus). */
async function settled(doc: Document) {
  const wait = Promise.all([...doc.images].map((img) => img.decode().catch(() => undefined))).then(
    () => doc.fonts?.ready,
  );
  await Promise.race([wait, new Promise((resolve) => setTimeout(resolve, 8000))]);
}

/**
 * Document exporté après mise en page mesurée : rendu dans un cadre caché (sans script), à la largeur
 * du texte, avec ses règles d'impression ; les paragraphes de trois lignes y sont marqués et les
 * décisions de `planLayout` écrites. Renvoie le document inchangé s'il n'y a rien à changer ou si la
 * mesure est impossible.
 */
export async function withPrintLayout(
  html: string,
  print: Pick<PrintSettings, "format" | "orientation" | "margins">,
  options: { autoH1: boolean },
): Promise<string> {
  if (typeof document === "undefined") return html;
  const layout = needsPrintLayout(html, options.autoH1);
  if (!layout && !/<(p|li)[\s>]/.test(html)) return html;
  const area = textArea(print);
  // Les règles d'impression s'appliquent à l'écran le temps de la mesure (repérées pour être rendues).
  const MARK = "/*nt-measure*/";
  const screen = html.replace(/@media print\b/g, `@media all ${MARK}`);
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;left:-30000px;top:0;width:${area.width}px;height:${Math.ceil(area.height)}px;border:0;opacity:0;pointer-events:none`;
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("measure timeout")), 20_000);
      frame.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      frame.srcdoc = screen;
      document.body.appendChild(frame);
    });
    const doc = frame.contentDocument;
    if (!doc?.querySelector(".page")) return html;
    await settled(doc);
    // (avant la mesure des blocs : un paragraphe marqué ne se coupe plus)
    let changed = markThreeLines(doc) > 0;
    if (layout) {
      const { elements, items } = measureFlow(doc, { autoH1: options.autoH1, textWidth: area.width });
      const plan = planLayout(items, area.height);
      if (plan.breakBefore.length || plan.moves.length || Object.keys(plan.widths).length) {
        applyPlan(elements, plan);
        changed = true;
      }
    }
    if (!changed) return html;
    for (const style of doc.querySelectorAll("style"))
      style.textContent = (style.textContent ?? "").split(`@media all ${MARK}`).join("@media print");
    return `<!doctype html>\n${doc.documentElement.outerHTML}\n`;
  } catch {
    return html;
  } finally {
    frame.remove();
  }
}
