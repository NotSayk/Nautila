import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  FilePlus2,
  GalleryVertical,
  Maximize,
  MoveHorizontal,
  MoreHorizontal,
  Ruler,
  RotateCw,
  TextSelect,
  Trash2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { PageLayout } from "../data/pages";
import { bandPreview, PAPER_FORMATS, type Band, type BandContext, type Margins } from "../export/printSettings";
import { blockSpacers, naturalOffset, type TextSpacer } from "../editor/pageFlow";
import { ANNOUNCED, CODE_LINES, codeLines, isAnnounceElement, isLeadInElement, SMALL_CODE } from "../export/leadIn";
import { LEAD_TARGETS, SMALL_TABLE } from "../export/html";
import { AUTO_BREAK_FILL, type PageBreakBefore } from "../editor/docStyle";
import type { NautilaEditor } from "../editor/schema";
import { useT } from "../i18n";
import { IconButton, Menu } from "./common";
import { confirmDialog, notify } from "./dialogs";
import { deleteSheet, duplicateSheet, focusSheet, insertBlankSheet, moveSheet, rotateSheet, selectSheet } from "./sheetActions";
import {
  arrange,
  blockCss,
  columnWidth,
  COLUMN_GAP,
  contentHeight,
  contentWidth,
  FOOTNOTE_SEPARATOR,
  MM,
  paginate,
  safeId,
  SHEET_GAP,
  type BlockStyle,
  type FlowBlock,
  type FlowFootnote,
  type PageSpec,
  type Pagination,
  wordStart,
} from "./sheetLayout";

/** Taille d'une feuille A4 en pixels, selon l'orientation. */
export function sheetSize(layout: PageLayout) {
  const [w, h] = PAPER_FORMATS.A4;
  return layout === "a4-landscape" ? { width: h * MM, height: w * MM } : { width: w * MM, height: h * MM };
}

/** Décalage vertical d'un élément par rapport à un ancêtre positionné (sans les transformations). */
function offsetWithin(el: HTMLElement, ancestor: HTMLElement): number {
  let top = 0;
  for (let node: HTMLElement | null = el; node && node !== ancestor; node = node.offsetParent as HTMLElement | null)
    top += node.offsetTop;
  return top;
}

/** Préférences d'affichage, propres à l'appareil. */
function stored<T>(key: string, read: (v: string | null) => T): T {
  try {
    return read(localStorage.getItem(key));
  } catch {
    return read(null);
  }
}
function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* préférence non mémorisée */
  }
}
const COLUMNS_KEY = "nautila.sheetColumns";
export const storedColumns = (): 1 | 2 => stored(COLUMNS_KEY, (v) => (v === "2" ? 2 : 1));
export const storeColumns = (columns: 1 | 2) => store(COLUMNS_KEY, String(columns));

/** Zoom : ajusté à la largeur, page entière, ou pourcentage. */
export type Zoom = "width" | "page" | number;
const ZOOM_KEY = "nautila.sheetZoom";
const ZOOM_STEPS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];
const readZoom = (v: string | null): Zoom => (v === "page" ? "page" : v && Number(v) >= 10 ? Number(v) : "width");
const RULERS_KEY = "nautila.sheetRulers";
const THUMBS_KEY = "nautila.sheetThumbs";

/** Blocs que l'on peut couper entre deux lignes. */
const SPLITTABLE = new Set([
  "paragraph",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
  "quote",
  "codeBlock",
]);

type Line = { top: number; at: { node: Text; offset: number } };

/** Premier caractère d'un nœud de texte qui commence à la hauteur `top` ou plus bas (recherche dichotomique). */
function firstCharAtOrBelow(node: Text, top: number, range: Range) {
  let lo = 0;
  let hi = node.length - 1;
  let found = node.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    range.setStart(node, mid);
    range.setEnd(node, mid + 1);
    const r = range.getClientRects()[0] ?? range.getBoundingClientRect();
    if (r.top >= top - 1) {
      found = mid;
      hi = mid - 1;
    } else lo = mid + 1;
  }
  return found;
}

/** Débuts de ligne d'un bloc (positions naturelles), avec le premier caractère de chaque ligne. */
function measureLines(outer: HTMLElement, scale: number, spacers: { top: number; height: number }[]): Line[] {
  const base = outer.getBoundingClientRect();
  const found: Line[] = [];
  const walker = document.createTreeWalker(outer, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      n.parentElement?.closest("[contenteditable=false], .sheet-spacer, textarea")
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  const range = document.createRange();
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!node.textContent?.trim()) continue;
    range.selectNodeContents(node);
    const lh = parseFloat(getComputedStyle(node.parentElement!).lineHeight);
    const rects = [...range.getClientRects()].filter((r) => r.width >= 0.5);
    rects.forEach((r, i) => {
      const glyphTop = (r.top - base.top) / scale;
      const glyphH = r.height / scale;
      const lineTop = glyphTop - (Number.isFinite(lh) && lh > glyphH ? (lh - glyphH) / 2 : 0);
      const natural = naturalOffset(lineTop + 0.5, spacers) - 0.5;
      if (found.some((l) => Math.abs(l.top - natural) < 3)) return;
      const offset = wordStart(node.data, i === 0 ? 0 : firstCharAtOrBelow(node, r.top, range));
      if (offset >= node.length) return;
      found.push({ top: natural, at: { node, offset } });
    });
  }
  return found.sort((a, b) => a.top - b.top);
}

type Measured = {
  blocks: FlowBlock[];
  specs: PageSpec[];
  lines: Map<string, Line[]>;
  rows: Map<string, number[]>;
  notes: Map<string, { number: number; text: string }>;
  /** Mesure différée des lignes d'un bloc. */
  lazy: Map<string, () => void>;
  /** Pages de garde (blocs). */
  covers: Set<string>;
};

/** Résultat de la mise en page, pour l'affichage. */
type Layout = {
  pagination: Pagination;
  specs: PageSpec[];
  css: string;
  /** Blocs de premier niveau qui commencent sur chaque feuille. */
  sheets: string[][];
  notes: Map<string, { number: number; text: string }>;
  /** Feuilles occupées par une page de garde. */
  coverSheets: number[];
};

const EMPTY: Layout = {
  pagination: {
    pages: [{ spec: 0, footnotes: [], footnoteHeight: 0, blocks: [], continued: false }],
    placements: [],
    spacers: [],
    wanted: [],
  },
  specs: [],
  coverSheets: [],
  css: "",
  sheets: [[]],
  notes: new Map(),
};

/** Demande à la vue des feuilles de tourner la feuille affichée (menu « … » de la page). */
export const ROTATE_SHEET_EVENT = "nautila:rotate-sheet";

/**
 * Page affichée en feuilles A4 : le titre (s'il est affiché) et l'éditeur forment un seul flux ; chaque
 * bloc est déplacé vers la feuille et la colonne où il tombe, un long paragraphe est coupé entre deux
 * lignes. Les marges, l'en-tête, le pied de page et les notes sont ceux de l'impression, pour que
 * l'écran ressemble au PDF.
 */
export function SheetStage({
  layout,
  columns,
  margins,
  bands,
  bandsOnFirstPage,
  bandsOnCover = false,
  firstNumber = 1,
  breakBeforeH1 = false,
  h1Break = "never",
  ctx,
  fontSize,
  getEditor,
  setSpacers,
  onMarginsChange,
  onBackgroundClick,
  onHeadingPages,
  onSheets,
  above,
  overlay,
  children,
}: {
  layout: PageLayout;
  columns: 1 | 2;
  /** En millimètres. */
  margins: Margins;
  bands: { header: Band; footer: Band };
  bandsOnFirstPage: boolean;
  /** En-tête et pied aussi sur les pages de garde. */
  bandsOnCover?: boolean;
  /** Numéro de la première feuille numérotée (les pages de garde du début ne comptent pas). */
  firstNumber?: number;
  breakBeforeH1?: boolean;
  /** Nouvelle page avant les titres de niveau 1, selon le style du document (headings.h1.pageBreakBefore). */
  h1Break?: PageBreakBefore;
  ctx: BandContext;
  /** Taille du texte en points (celle de l'impression). */
  fontSize: number;
  getEditor: () => NautilaEditor | null;
  setSpacers: (spacers: TextSpacer[]) => void;
  /** Marges changées avec les règles (en millimètres). */
  onMarginsChange?: (margins: Margins) => void;
  /** Clic sur une feuille en dehors du texte. */
  onBackgroundClick: () => void;
  /** Numéro de la feuille de chaque titre (sommaire du PDF). */
  onHeadingPages?: (pages: Record<string, number>) => void;
  /** Nombre de feuilles et de pages de garde au début (numéros du PDF). */
  onSheets?: (info: { count: number; covers: number }) => void;
  /** Contenu affiché au-dessus des feuilles (titre quand il n'est pas sur la feuille). */
  above?: React.ReactNode;
  /** Calque posé sur toutes les feuilles (dessins), en pixels de la feuille. */
  overlay?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useT();
  const headingPagesRef = useRef(onHeadingPages);
  headingPagesRef.current = onHeadingPages;
  const sheetsRef = useRef(onSheets);
  sheetsRef.current = onSheets;
  const scope = `sheet-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [zoom, setZoomState] = useState<Zoom>(() => stored(ZOOM_KEY, readZoom));
  const setZoom = (z: Zoom) => {
    setZoomState(z);
    store(ZOOM_KEY, String(z));
  };
  const [rulers, setRulers] = useState(() => stored(RULERS_KEY, (v) => v === "1"));
  const [thumbs, setThumbs] = useState(() => stored(THUMBS_KEY, (v) => v === "1"));
  /** Marges pendant qu'on les tire avec la règle. */
  const [dragMargins, setDragMargins] = useState<Margins | null>(null);
  const mm = dragMargins ?? margins;

  const size = sheetSize(layout);
  const marginsPx = useMemo(
    () => ({ top: mm.top * MM, right: mm.right * MM, bottom: mm.bottom * MM, left: mm.left * MM }),
    [mm.top, mm.right, mm.bottom, mm.left],
  );
  const base: PageSpec = useMemo(
    () => ({ width: size.width, height: size.height, margins: marginsPx, columns: 1 }),
    [size.width, size.height, marginsPx],
  );
  const flow = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const noteProbe = useRef<HTMLDivElement>(null);
  const sheetEls = useRef<(HTMLDivElement | null)[]>([]);
  const [available, setAvailable] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = view.current;
    if (!el) return;
    const measure = () => {
      const style = getComputedStyle(el);
      setAvailable({
        width: el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        height: window.innerHeight - 44 - 40 - 32,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [thumbs]);
  const [state, setState] = useState<Layout>(EMPTY);
  const scaleRef = useRef(1);

  // Mesure du flux, pagination, puis styles et espaces de coupure.
  useLayoutEffect(() => {
    const el = flow.current;
    if (!el) return;
    let frame = 0;
    const specFor = (orientation: string, cols: number): PageSpec => {
      const landscape = orientation ? orientation === "landscape" : layout === "a4-landscape";
      const [w, h] = PAPER_FORMATS.A4;
      return {
        width: (landscape ? h : w) * MM,
        height: (landscape ? w : h) * MM,
        margins: marginsPx,
        columns: cols === 2 ? 2 : 1,
      };
    };
    const measure = (): Measured => {
      const scale = scaleRef.current;
      const blocks: FlowBlock[] = [];
      const specs: PageSpec[] = [base];
      const lines = new Map<string, Line[]>();
      const rows = new Map<string, number[]>();
      const notes = new Map<string, { number: number; text: string }>();
      const lazy = new Map<string, () => void>();
      const noteTexts: { key: string; text: string; section: number }[] = [];
      let spacerSum = 0;
      let section = 0;
      // Titre de la page en haut du flux : il reste en haut de la première feuille.
      const head = el.querySelector<HTMLElement>(":scope > .sheet-head");
      if (head && head.offsetHeight) blocks.push({ id: "__head", top: 0, height: head.offsetHeight, section: 0 });
      const covers = new Set<string>();
      let noteNumber = 0;
      const leads = new Set<number>();
      const announces = new Set<number>();
      // Type de chaque bloc mesuré (mêmes indices que `blocks`, titre de la page compris).
      const types: string[] = blocks.map(() => "");
      const pendingNotes: { block: FlowBlock; key: string; offset: number }[] = [];
      for (const outer of el.querySelectorAll<HTMLElement>(".bn-editor > .bn-block-group > .bn-block-outer")) {
        const id = outer.dataset.id;
        if (!id) continue;
        const content = outer.querySelector<HTMLElement>(
          ":scope > .bn-block > .bn-block-content, :scope > .bn-block > .react-renderer > .bn-block-content",
        );
        const type = content?.dataset.contentType ?? "";
        const own = outer.querySelector(".sheet-spacer") ? blockSpacers(outer, scale) : [];
        const ownTotal = own.reduce((s, x) => s + x.height, 0);
        const actualTop = offsetWithin(outer, el);
        const block: FlowBlock = {
          id,
          top: actualTop - spacerSum,
          height: Math.max(0, outer.offsetHeight - ownTotal),
          section,
        };
        spacerSum += ownTotal;
        if (type === "coverPage") {
          // Page de garde : seule sur sa feuille.
          block.breakBefore = true;
          block.breakAfter = true;
          covers.add(id);
        } else if (type === "pageBreak") block.kind = "pageBreak";
        else if (type === "sectionBreak") {
          block.kind = "sectionBreak";
          const s = outer.querySelector<HTMLElement>(".section-break");
          specs.push(specFor(s?.dataset.sectionOrientation ?? "", Number(s?.dataset.sectionColumns) || 1));
          section = specs.length - 1;
        } else if (type === "heading") {
          block.keepWithNext = true;
          if (content?.dataset.level === "1") {
            if (breakBeforeH1 || h1Break === "always") block.breakBefore = true;
            else if (h1Break === "auto") block.autoBreak = AUTO_BREAK_FILL;
          }
        } else if (type === "paragraph" && content && isLeadInElement(content)) leads.add(blocks.length);
        else if (type === "paragraph" && content && isAnnounceElement(content)) announces.add(blocks.length);
        types.push(type);
        // Lignes (ou rangées) mesurées seulement si le bloc tombe en bas d'une feuille (voir run).
        const splitHere = columns === 1 && !block.kind;
        // Code : un petit bloc n'est pas coupé, un long garde trois lignes de chaque côté (comme à l'impression).
        const code = type === "codeBlock" ? codeLines(content?.querySelector("pre")?.textContent ?? "") : 0;
        if (code > SMALL_CODE) block.keepLines = CODE_LINES;
        if (splitHere && SPLITTABLE.has(type) && (type !== "codeBlock" || code > SMALL_CODE))
          lazy.set(id, () => {
            const found = measureLines(outer, scale, own);
            if (found.length > 1) {
              lines.set(id, found);
              block.lines = found.slice(1).map((l) => l.top);
            }
          });
        else if (splitHere && type === "table")
          lazy.set(id, () => {
            const trs = [...outer.querySelectorAll<HTMLElement>("tr")];
            // Un petit tableau ne se coupe pas (comme à l'impression, voir html.ts).
            if (trs.filter((tr) => tr.querySelector(":scope > td")).length <= SMALL_TABLE) return;
            const tops = trs.map((tr) => offsetWithin(tr, el) - actualTop);
            if (tops.length > 1) {
              rows.set(id, tops);
              block.lines = tops.slice(1);
              block.splitByTransform = true;
            }
          });
        // Bloc déjà coupé : mesuré tout de suite, sa coupure reste stable.
        if (own.length) {
          lazy.get(id)?.();
          lazy.delete(id);
        }
        for (const ref of outer.querySelectorAll<HTMLElement>(".footnote-ref")) {
          const key = `n${noteNumber++}`;
          const text = ref.dataset.footnote ?? "";
          notes.set(key, { number: noteNumber, text });
          noteTexts.push({ key, text, section: block.section });
          const offset = naturalOffset(
            (ref.getBoundingClientRect().top - outer.getBoundingClientRect().top) / scale,
            own,
          );
          pendingNotes.push({ block, key, offset });
        }
        blocks.push(block);
      }
      // Hauteur de chaque note, mesurée avec le style des notes à la largeur de sa colonne.
      const probe = noteProbe.current;
      if (probe && noteTexts.length) {
        probe.replaceChildren();
        const els = noteTexts.map((n) => {
          const d = document.createElement("div");
          d.className = "sheet-note";
          d.style.width = `${columnWidth(specs[n.section] ?? base)}px`;
          d.textContent = `${notes.get(n.key)!.number}. ${n.text}`;
          probe.appendChild(d);
          return d;
        });
        const heights = new Map(noteTexts.map((n, i) => [n.key, els[i].offsetHeight]));
        for (const p of pendingNotes) {
          const note: FlowFootnote = { key: p.key, offset: p.offset, height: heights.get(p.key) ?? 0 };
          (p.block.footnotes ??= []).push(note);
        }
        probe.replaceChildren();
      }
      // Intertitre (paragraphe court en gras) : gardé avec un tableau, une liste, du code ou un paragraphe.
      for (const k of leads) if (LEAD_TARGETS.has(types[k + 1] ?? "")) blocks[k].keepWithNext = true;
      // Paragraphe court qui finit par « : » : gardé avec le code, le tableau ou la liste qu'il annonce.
      for (const k of announces) if (ANNOUNCED.has(types[k + 1] ?? "")) blocks[k].keepWithNext = true;
      return { blocks, specs, lines, rows, notes, lazy, covers };
    };

    const run = () => {
      frame = 0;
      const m = measure();
      let pagination = paginate(m.blocks, m.specs);
      for (let pass = 0; pass < 8; pass++) {
        const todo = pagination.wanted.filter((id) => m.lazy.has(id));
        if (!todo.length) break;
        for (const id of todo) {
          m.lazy.get(id)!();
          m.lazy.delete(id);
        }
        pagination = paginate(m.blocks, m.specs);
      }
      if (import.meta.env.DEV) (window as unknown as { __sheet: unknown }).__sheet = { m, pagination };
      const display = arrange(pagination.pages, m.specs, columns);
      const origins = display.origins.map((o, k) => {
        const spec = m.specs[pagination.pages[k].spec] ?? base;
        return columns === 1 ? { x: o.x + (display.width - spec.width) / 2, y: o.y } : o;
      });
      const flowX = origins[0].x + base.margins.left;
      const flowY = origins[0].y + base.margins.top;
      const styles: BlockStyle[] = [];
      for (const p of pagination.placements) {
        if (p.id === "__head") continue;
        const spec = m.specs[pagination.pages[p.page].spec] ?? base;
        const cols = m.specs[p.section] ?? spec;
        const x = origins[p.page].x + spec.margins.left + p.column * (columnWidth(cols) + COLUMN_GAP);
        const y = origins[p.page].y + spec.margins.top + p.y;
        const width = columnWidth(cols);
        styles.push({
          id: p.id,
          dx: x - flowX,
          dy: y - flowY - (p.top + p.spacerAbove),
          width: Math.abs(width - contentWidth(base)) > 0.5 ? width : undefined,
        });
      }
      let css = blockCss(`.${scope}`, styles);
      // Tableaux coupés : les rangées suivantes descendent sur la feuille d'après.
      const rowShift = new Map<string, { index: number; height: number }[]>();
      const text: TextSpacer[] = [];
      for (const s of pagination.spacers) {
        if (s.transform) {
          const tops = m.rows.get(s.id) ?? [];
          const index = tops.findIndex((top) => Math.abs(top - s.offset) < 0.5);
          if (index > 0) rowShift.set(s.id, [...(rowShift.get(s.id) ?? []), { index, height: s.height }]);
        } else {
          const block = m.blocks.find((b) => b.id === s.id);
          const line = m.lines.get(s.id)?.find((l) => Math.abs(l.top - s.offset) < 0.5);
          if (block && line) text.push({ id: s.id, offset: s.offset, at: line.at, height: s.height });
        }
      }
      for (const [id, shifts] of rowShift) {
        const table = `.${scope} .bn-block-outer[data-id="${safeId(id)}"] table`;
        // Bordures séparées : celles d'un tableau à bordures fusionnées sont dessinées par le tableau,
        // et resteraient en place pendant que les rangées descendent (le texte passerait sur les traits).
        // Chaque cellule trace son bord droit et son bas ; la première colonne et la première rangée de
        // chaque morceau tracent aussi le gauche et le haut.
        css += `\n${table} { border-collapse: separate; border-spacing: 0; }`;
        // Les rangées déplacées dépassent du tableau : s'il pouvait défiler (overflow: hidden de
        // BlockNote), placer le curseur dans l'une d'elles le ferait défiler à l'intérieur de son
        // cadre, et tout le tableau remonterait, coupé en bas.
        css += `\n.${scope} .bn-block-outer[data-id="${safeId(id)}"] :is(.tableWrapper, table) { overflow: visible; }`;
        css += `\n${table} :is(td, th) { border-top-width: 0; border-left-width: 0; }`;
        css += `\n${table} tr > :is(td, th):first-child { border-left-width: 1px; }`;
        css += `\n${table} tr:first-child > :is(td, th) { border-top-width: 1px; }`;
        let total = 0;
        for (const { index, height } of shifts) {
          total += height;
          css += `\n${table} tr:nth-child(n+${index + 1}) { transform: translateY(${Math.round(total)}px); }`;
          css += `\n${table} tr:nth-child(${index + 1}) > :is(td, th) { border-top-width: 1px; }`;
        }
      }
      setSpacers(text);
      const sheets: string[][] = pagination.pages.map(() => []);
      for (const p of pagination.placements) if (p.id !== "__head") sheets[p.page].push(p.id);
      const coverSheets = sheets.flatMap((ids, k) => (ids.some((id) => m.covers.has(id)) ? [k] : []));
      let leading = 0;
      while (coverSheets.includes(leading)) leading++;
      // Sommaire et table des figures : numéro de la feuille de chaque titre et de chaque image (celle
      // du bloc de premier niveau qui le contient).
      const pageOf = new Map(pagination.placements.map((p) => [p.id, p.page]));
      const headingPages: Record<string, number> = {};
      for (const h of el.querySelectorAll<HTMLElement>(
        '.bn-block-content[data-content-type="heading"], .bn-block-content[data-content-type="image"]',
      )) {
        const own = h.closest<HTMLElement>(".bn-block-outer");
        let top = own;
        for (let up = top?.parentElement?.closest<HTMLElement>(".bn-block-outer"); up; up = up.parentElement?.closest<HTMLElement>(".bn-block-outer"))
          top = up;
        const page = top?.dataset.id !== undefined ? pageOf.get(top.dataset.id) : undefined;
        if (own?.dataset.id && page !== undefined) headingPages[own.dataset.id] = page + firstNumber - leading;
      }
      for (const [id, n] of Object.entries(headingPages))
        css += `\n.${scope} .toc button[data-heading="${safeId(id)}"] { --toc-page: "${n}"; }`;
      headingPagesRef.current?.(headingPages);
      sheetsRef.current?.({ count: pagination.pages.length, covers: leading });
      setState((prev) =>
        prev.css === css &&
        prev.coverSheets.join() === coverSheets.join() &&
        JSON.stringify(prev.pagination.pages) === JSON.stringify(pagination.pages) &&
        JSON.stringify([...prev.notes]) === JSON.stringify([...m.notes]) &&
        prev.specs.length === m.specs.length &&
        prev.specs.every((s, i) => s.width === m.specs[i].width && s.columns === m.specs[i].columns && s.margins === m.specs[i].margins)
          ? prev
          : { pagination, specs: m.specs, css, sheets, notes: m.notes, coverSheets },
      );
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(run);
    };
    run();
    const resize = new ResizeObserver(schedule);
    resize.observe(el);
    const mutations = new MutationObserver(schedule);
    mutations.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["data-footnote", "data-section-orientation", "data-section-columns", "data-level"] });
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
    };
  }, [base, marginsPx, columns, layout, breakBeforeH1, h1Break, scope, setSpacers, firstNumber]);

  // Affichage des feuilles.
  const { pagination } = state;
  const specs = state.specs.length ? state.specs : [base];
  const display = arrange(pagination.pages, specs, columns);
  const origins = display.origins.map((o, k) => {
    const spec = specs[pagination.pages[k].spec] ?? base;
    return columns === 1 ? { x: o.x + (display.width - spec.width) / 2, y: o.y } : o;
  });
  const sheetCount = pagination.pages.length;
  const maxSheetHeight = Math.max(...specs.map((s) => s.height));
  const fitWidth = available.width > 0 ? Math.min(1, available.width / display.width) : 1;
  const scale =
    zoom === "width"
      ? fitWidth
      : zoom === "page"
        ? Math.min(fitWidth, available.height > 0 ? available.height / maxSheetHeight : 1)
        : zoom / 100;
  scaleRef.current = scale;
  const percent = Math.round(scale * 100);
  const zoomBy = (dir: 1 | -1) => {
    const next =
      dir > 0 ? ZOOM_STEPS.find((z) => z > percent + 0.5) ?? 300 : [...ZOOM_STEPS].reverse().find((z) => z < percent - 0.5) ?? 25;
    setZoom(next);
  };

  // Feuille courante : celle qui occupe le haut de l'écran.
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    const onScroll = () => {
      const line = 44 + 40 + Math.min(200, window.innerHeight / 3);
      let best = 0;
      sheetEls.current.slice(0, sheetCount).forEach((s, k) => {
        if (s && s.getBoundingClientRect().top <= line) best = k;
      });
      setCurrent(best);
    };
    onScroll();
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, [sheetCount, scale, columns]);
  const goTo = useCallback(
    (k: number, focus = true) => {
      const target = Math.max(0, Math.min(sheetCount - 1, k));
      sheetEls.current[target]?.scrollIntoView({ block: "start", behavior: "smooth" });
      setCurrent(target);
      const editor = getEditor();
      if (focus && editor) focusSheet(editor, state.sheets, target);
    },
    [sheetCount, getEditor, state.sheets],
  );

  // Raccourcis : Pg préc. / Pg suiv., Ctrl+G, zoom.
  const pageInput = useRef<HTMLInputElement>(null);
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e: KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    const inside = !!view.current?.contains(document.activeElement) || document.activeElement === document.body;
    if (!inside || e.defaultPrevented) return;
    if (!mod && !e.altKey && !e.shiftKey && (e.key === "PageDown" || e.key === "PageUp")) {
      e.preventDefault();
      goTo(current + (e.key === "PageDown" ? 1 : -1));
    } else if (mod && !e.altKey && e.key.toLowerCase() === "g") {
      e.preventDefault();
      pageInput.current?.focus();
      pageInput.current?.select();
    } else if (mod && !e.altKey && (e.key === "=" || e.key === "+")) {
      e.preventDefault();
      zoomBy(1);
    } else if (mod && !e.altKey && e.key === "-") {
      e.preventDefault();
      zoomBy(-1);
    } else if (mod && !e.altKey && e.key === "0") {
      e.preventDefault();
      setZoom("width");
    }
  };
  // « Tourner seulement la feuille affichée », depuis le menu « … » de la page.
  const rotateCurrent = useRef(() => {});
  rotateCurrent.current = () => void act("rotate");
  useEffect(() => {
    const rotate = () => rotateCurrent.current();
    window.addEventListener(ROTATE_SHEET_EVENT, rotate);
    return () => window.removeEventListener(ROTATE_SHEET_EVENT, rotate);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** La feuille `k` est-elle en paysage (plus large que haute) ? */
  const isLandscape = (k: number) => {
    const spec = state.specs[state.pagination.pages[k]?.spec ?? 0];
    return !!spec && spec.width > spec.height;
  };
  const act = async (action: "insert" | "duplicate" | "select" | "delete" | "rotate", k = current) => {
    // Après la fermeture du menu, qui rend le focus à son bouton : le curseur va ensuite dans la feuille.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const editor = getEditor();
    if (!editor) return;
    if (action === "insert") insertBlankSheet(editor, state.sheets, k);
    else if (action === "duplicate") duplicateSheet(editor, state.sheets, k);
    else if (action === "select") selectSheet(editor, state.sheets, k);
    else if (action === "rotate") rotateSheet(editor, state.sheets, k, isLandscape(k), base.width > base.height);
    else if (
      await confirmDialog({ message: t("sheetDeleteConfirm").replace("{n}", String(numberOf(k))), danger: true })
    ) {
      deleteSheet(editor, state.sheets, k);
      editor.focus();
      notify(t("sheetDeleted"), { action: { label: t("undoAction"), run: () => editor.undo() } });
    }
  };

  // Pages de garde du début : ni numéro, ni en-tête, et elles ne comptent pas.
  let leadingCovers = 0;
  while (state.coverSheets.includes(leadingCovers)) leadingCovers++;
  const numberOf = (k: number) => k + firstNumber - leadingCovers;
  // (nombre de feuilles numérotées, comme dans le PDF)
  const total = sheetCount - leadingCovers;
  const band = (b: Band, k: number) =>
    (["left", "center", "right"] as const).map((side) => (
      <span
        key={side}
        className={`min-w-0 flex-1 truncate ${side === "center" ? "text-center" : side === "right" ? "text-right" : ""}`}
      >
        {bandPreview(b[side], ctx, numberOf(k), total)}
      </span>
    ));

  const sheetMenu = [
    { icon: <FilePlus2 size={16} />, label: t("sheetInsert"), onClick: () => void act("insert") },
    { icon: <Copy size={16} />, label: t("sheetDuplicate"), onClick: () => void act("duplicate") },
    { icon: <TextSelect size={16} />, label: t("sheetSelect"), onClick: () => void act("select") },
    {
      icon: <RotateCw size={16} />,
      label: t(isLandscape(current) ? "sheetRotatePortrait" : "sheetRotateLandscape"),
      onClick: () => void act("rotate"),
    },
    "separator" as const,
    { icon: <Trash2 size={16} />, label: t("sheetDelete"), danger: true, onClick: () => void act("delete") },
  ];

  return (
    <div className="sheet-wrap">
      <div
        role="toolbar"
        aria-label={t("sheetToolbar")}
        className="no-print sticky top-11 z-[9] mx-auto flex h-10 w-fit max-w-full items-center gap-0.5 rounded-lg bg-bg/95 px-1 text-sm text-muted shadow-[0_0_0_1px_var(--color-line)] backdrop-blur"
      >
        <IconButton
          label={t("sheetThumbnails")}
          aria-pressed={thumbs}
          className={thumbs ? "bg-hover text-ink" : ""}
          onClick={() => {
            setThumbs(!thumbs);
            store(THUMBS_KEY, thumbs ? "0" : "1");
          }}
        >
          <GalleryVertical size={16} />
        </IconButton>
        <span className="mx-1 h-5 w-px bg-line" />
        <IconButton label={t("sheetPrev")} onClick={() => goTo(current - 1)} disabled={current === 0}>
          <ChevronUp size={16} />
        </IconButton>
        <label className="flex items-center gap-1 whitespace-nowrap px-1">
          <span className="max-sm:hidden">{t("sheetPage")}</span>
          <input
            key={current}
            ref={pageInput}
            title={t("sheetGoTo")}
            aria-label={t("sheetGoTo")}
            defaultValue={numberOf(current)}
            inputMode="numeric"
            className="h-6 w-9 rounded bg-hover text-center text-ink"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                const n = parseInt(e.currentTarget.value, 10);
                if (Number.isFinite(n)) goTo(n - firstNumber + leadingCovers);
              } else if (e.key === "Escape") getEditor()?.focus();
            }}
          />
          <span>/ {total}</span>
        </label>
        <IconButton label={t("sheetNext")} onClick={() => goTo(current + 1)} disabled={current >= sheetCount - 1}>
          <ChevronDown size={16} />
        </IconButton>
        <IconButton
          label={t(isLandscape(current) ? "sheetRotatePortrait" : "sheetRotateLandscape")}
          onClick={() => void act("rotate")}
        >
          <RotateCw size={16} />
        </IconButton>
        <Menu
          label={t("sheetMenu")}
          className="grid size-7 place-items-center rounded-md hover:bg-hover"
          trigger={<MoreHorizontal size={16} />}
          items={sheetMenu}
        />
        <span className="mx-1 h-5 w-px bg-line" />
        <IconButton label={t("zoomOut")} onClick={() => zoomBy(-1)}>
          <ZoomOut size={16} />
        </IconButton>
        <button
          className="h-7 min-w-12 rounded-md px-1 tabular-nums hover:bg-hover"
          title={t("zoomFitWidth")}
          onClick={() => setZoom(zoom === "width" ? 100 : "width")}
        >
          {percent} %
        </button>
        <IconButton label={t("zoomIn")} onClick={() => zoomBy(1)}>
          <ZoomIn size={16} />
        </IconButton>
        <IconButton
          label={t("zoomFitWidth")}
          aria-pressed={zoom === "width"}
          className={`max-sm:hidden ${zoom === "width" ? "bg-hover text-ink" : ""}`}
          onClick={() => setZoom("width")}
        >
          <MoveHorizontal size={16} />
        </IconButton>
        <IconButton
          label={t("zoomFitPage")}
          aria-pressed={zoom === "page"}
          className={`max-sm:hidden ${zoom === "page" ? "bg-hover text-ink" : ""}`}
          onClick={() => setZoom("page")}
        >
          <Maximize size={16} />
        </IconButton>
        <span className="mx-1 h-5 w-px bg-line max-sm:hidden" />
        <IconButton
          label={t("sheetRulers")}
          aria-pressed={rulers}
          className={`max-sm:hidden ${rulers ? "bg-hover text-ink" : ""}`}
          onClick={() => {
            setRulers(!rulers);
            store(RULERS_KEY, rulers ? "0" : "1");
          }}
        >
          <Ruler size={16} />
        </IconButton>
      </div>

      <div className="flex items-start">
        {thumbs && (
          <Thumbnails
            sheets={state.sheets}
            specs={specs}
            pages={pagination.pages}
            current={current}
            firstNumber={firstNumber - leadingCovers}
            flow={flow}
            onPick={(k) => goTo(k)}
            onMove={(from, to) => {
              const editor = getEditor();
              if (editor) moveSheet(editor, state.sheets, from, to);
            }}
          />
        )}
        <div ref={view} className="sheet-view min-w-0 flex-1 overflow-x-auto px-6 pb-16 pt-4 max-md:px-2">
          {above}
          <style>{state.css}</style>
          <div className="mx-auto" style={{ width: display.width * scale, height: display.height * scale }}>
            <div
              className="sheet-stage relative origin-top-left"
              style={{
                width: display.width,
                height: display.height,
                transform: scale !== 1 ? `scale(${scale})` : undefined,
              }}
            >
              {pagination.pages.map((p, k) => {
                const spec = specs[p.spec] ?? base;
                return (
                  <div
                    key={k}
                    ref={(node) => {
                      sheetEls.current[k] = node;
                    }}
                    data-sheet={k}
                    onMouseDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      e.preventDefault();
                      const editor = getEditor();
                      const last = state.sheets[k]?.[state.sheets[k].length - 1];
                      const block = editor && last && editor.getBlock(last);
                      if (k < sheetCount - 1 && block && block.type !== "pageBreak" && block.type !== "sectionBreak") {
                        try {
                          editor.setTextCursorPosition(block, "end");
                          editor.focus();
                          return;
                        } catch {
                          /* bloc sans texte */
                        }
                      }
                      onBackgroundClick();
                    }}
                    className="sheet absolute cursor-text scroll-mt-24 bg-bg"
                    style={{ left: origins[k].x, top: origins[k].y, width: spec.width, height: spec.height }}
                  />
                );
              })}
              <div
                ref={flow}
                className={`sheet-flow ${scope} absolute`}
                style={
                  {
                    left: origins[0].x + base.margins.left,
                    top: origins[0].y + base.margins.top,
                    width: contentWidth(base),
                    "--page-pad": "0px",
                    "--sheet-font": `${fontSize}pt`,
                    "--sheet-content-h": `${contentHeight(base)}px`,
                  } as React.CSSProperties
                }
              >
                {children}
              </div>
              <SheetChrome
                pages={pagination.pages}
                specs={specs}
                origins={origins}
                notes={state.notes}
                bands={bands}
                showBands={(k) => (k > 0 || bandsOnFirstPage) && (bandsOnCover || !state.coverSheets.includes(k))}
                band={band}
                columns={columns}
                rulers={rulers}
                rulerMargins={mm}
                scale={scale}
                onRulerDrag={(next, done) => {
                  if (done) {
                    setDragMargins(null);
                    onMarginsChange?.(next);
                  } else setDragMargins(next);
                }}
                labels={{ top: t("marginTop"), bottom: t("marginBottom"), left: t("marginLeft"), right: t("marginRight") }}
              />
              {overlay}
              <div ref={noteProbe} aria-hidden className="pointer-events-none invisible absolute left-0 top-0" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Habillage des feuilles posé au-dessus du texte : marges masquées (rien ne déborde, comme à
 * l'impression), contour, en-tête, pied de page, notes et règles.
 */
function SheetChrome({
  pages,
  specs,
  origins,
  notes,
  showBands,
  bands,
  band,
  columns,
  rulers,
  rulerMargins,
  scale,
  onRulerDrag,
  labels,
}: {
  pages: Pagination["pages"];
  specs: PageSpec[];
  origins: { x: number; y: number }[];
  notes: Map<string, { number: number; text: string }>;
  showBands: (k: number) => boolean;
  bands: { header: Band; footer: Band };
  band: (b: Band, k: number) => React.ReactNode;
  columns: 1 | 2;
  rulers: boolean;
  rulerMargins: Margins;
  scale: number;
  onRulerDrag: (margins: Margins, done: boolean) => void;
  labels: Record<keyof Margins, string>;
}) {
  return (
    <div className="pointer-events-none absolute inset-0">
      {pages.map((p, k) => {
        const spec = specs[p.spec] ?? specs[0];
        const m = spec.margins;
        const o = origins[k];
        const below = columns === 1 && k < pages.length - 1 ? SHEET_GAP : 0;
        return (
          <div key={k}>
            {/* Marges haute et basse (et l'espace sous la feuille) : masquent ce qui déborde. */}
            {/* (Le fond de la feuille, papier quadrillé compris, est repris dans les marges.) */}
            <div className="sheet-mask absolute bg-bg" style={{ left: o.x, top: o.y, width: spec.width, height: m.top }} />
            <div
              className="sheet-mask absolute bg-bg"
              style={{
                left: o.x,
                top: o.y + spec.height - m.bottom,
                width: spec.width,
                height: m.bottom,
                backgroundPosition: `0 ${-(spec.height - m.bottom)}px`,
              }}
            />
            {below > 0 && (
              <div
                className="absolute bg-bg"
                style={{ left: o.x - 2, top: o.y + spec.height, width: spec.width + 4, height: below }}
              />
            )}
            <div
              className="absolute rounded-[1px] shadow-[0_0_0_1px_var(--color-line),0_2px_10px_rgba(0,0,0,0.08)]"
              style={{ left: o.x, top: o.y, width: spec.width, height: spec.height }}
            />
            {showBands(k) && (
              <>
                <div
                  className="sheet-band absolute flex items-end gap-2 pb-[3mm] text-[8.5pt] leading-none text-faint"
                  style={{ left: o.x + m.left, width: spec.width - m.left - m.right, top: o.y, height: m.top }}
                >
                  {band(bands.header, k)}
                </div>
                <div
                  className="sheet-band absolute flex items-start gap-2 pt-[3mm] text-[8.5pt] leading-none text-faint"
                  style={{
                    left: o.x + m.left,
                    width: spec.width - m.left - m.right,
                    top: o.y + spec.height - m.bottom,
                    height: m.bottom,
                  }}
                >
                  {band(bands.footer, k)}
                </div>
              </>
            )}
            {p.footnotes.length > 0 && (
              <div
                className="absolute"
                style={{
                  left: o.x + m.left,
                  width: columnWidth(spec),
                  top: o.y + spec.height - m.bottom - p.footnoteHeight - FOOTNOTE_SEPARATOR,
                }}
              >
                <div className="sheet-note-rule" style={{ height: FOOTNOTE_SEPARATOR }} />
                {p.footnotes.map((key) => {
                  const n = notes.get(key);
                  return (
                    <div key={key} className="sheet-note">
                      {n ? `${n.number}. ${n.text}` : ""}
                    </div>
                  );
                })}
              </div>
            )}
            {rulers && (
              <div
                className="absolute border border-dashed border-accent/40"
                style={{
                  left: o.x + m.left,
                  top: o.y + m.top,
                  width: spec.width - m.left - m.right,
                  height: spec.height - m.top - m.bottom,
                }}
              />
            )}
            {rulers && k === 0 && (
              <RulerHandles origin={o} spec={spec} margins={rulerMargins} scale={scale} onDrag={onRulerDrag} labels={labels} />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Règles de la première feuille : graduations en centimètres et poignées pour tirer les marges. */
function RulerHandles({
  origin,
  spec,
  margins,
  scale,
  onDrag,
  labels,
}: {
  origin: { x: number; y: number };
  spec: PageSpec;
  margins: Margins;
  scale: number;
  onDrag: (margins: Margins, done: boolean) => void;
  labels: Record<keyof Margins, string>;
}) {
  const R = 14;
  const cmX = Math.floor(spec.width / (10 * MM));
  const cmY = Math.floor(spec.height / (10 * MM));
  const start = (side: keyof Margins) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const from = { x: e.clientX, y: e.clientY };
    const initial = margins[side];
    let last = margins;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - from.x) / scale / MM;
      const dy = (ev.clientY - from.y) / scale / MM;
      const delta = side === "left" ? dx : side === "right" ? -dx : side === "top" ? dy : -dy;
      const value = Math.round(Math.min(80, Math.max(0, initial + delta)) * 2) / 2;
      last = { ...margins, [side]: value };
      onDrag(last, false);
    };
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      onDrag(last, true);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  };
  const m = spec.margins;
  const handle = (side: keyof Margins, style: React.CSSProperties, vertical: boolean) => (
    <div
      role="slider"
      aria-label={labels[side]}
      aria-valuenow={margins[side]}
      aria-valuemin={0}
      aria-valuemax={80}
      tabIndex={0}
      title={`${labels[side]} : ${margins[side]} mm`}
      onPointerDown={start(side)}
      onKeyDown={(e) => {
        const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const dir = side === "right" || side === "bottom" ? -step : step;
        onDrag({ ...margins, [side]: Math.min(80, Math.max(0, margins[side] + dir)) }, true);
      }}
      className={`pointer-events-auto absolute z-[1] rounded-sm bg-accent/80 hover:bg-accent ${vertical ? "cursor-ns-resize" : "cursor-ew-resize"}`}
      style={style}
    />
  );
  return (
    <>
      <div
        className="sheet-ruler absolute"
        style={{ left: origin.x, top: origin.y - R - 2, width: spec.width, height: R }}
      >
        <div className="absolute inset-y-0 bg-bg" style={{ left: m.left, right: m.right }} />
        {Array.from({ length: cmX + 1 }, (_, i) => (
          <span key={i} className="absolute bottom-0 w-px bg-faint" style={{ left: i * 10 * MM, height: i % 5 ? 4 : 8 }} />
        ))}
        {handle("left", { left: m.left - 4, top: 0, width: 8, height: R }, false)}
        {handle("right", { left: spec.width - m.right - 4, top: 0, width: 8, height: R }, false)}
      </div>
      <div
        className="sheet-ruler absolute"
        style={{ left: origin.x - R - 2, top: origin.y, width: R, height: spec.height }}
      >
        <div className="absolute inset-x-0 bg-bg" style={{ top: m.top, bottom: m.bottom }} />
        {Array.from({ length: cmY + 1 }, (_, i) => (
          <span key={i} className="absolute right-0 h-px bg-faint" style={{ top: i * 10 * MM, width: i % 5 ? 4 : 8 }} />
        ))}
        {handle("top", { top: m.top - 4, left: 0, height: 8, width: R }, true)}
        {handle("bottom", { top: spec.height - m.bottom - 4, left: 0, height: 8, width: R }, true)}
      </div>
    </>
  );
}

/** Panneau des feuilles : aperçu du début de chaque feuille ; un clic y mène, un glisser la déplace. */
function Thumbnails({
  sheets,
  specs,
  pages,
  current,
  firstNumber,
  flow,
  onPick,
  onMove,
}: {
  sheets: string[][];
  specs: PageSpec[];
  pages: Pagination["pages"];
  current: number;
  firstNumber: number;
  flow: React.RefObject<HTMLDivElement | null>;
  onPick: (k: number) => void;
  onMove: (from: number, to: number) => void;
}) {
  const t = useT();
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const excerpt = (ids: string[]) => {
    const el = flow.current;
    if (!el) return "";
    let text = "";
    for (const id of ids) {
      const outer = el.querySelector(`.bn-block-outer[data-id="${safeId(id)}"]`);
      for (const c of outer?.querySelectorAll(".bn-inline-content, pre code") ?? []) text += ` ${c.textContent ?? ""}`;
      if (text.length > 160) break;
    }
    return text.trim().slice(0, 160);
  };
  return (
    <nav
      aria-label={t("sheetThumbnails")}
      className="no-print sticky top-[100px] max-h-[calc(100dvh-110px)] w-36 shrink-0 overflow-y-auto px-3 pb-6 pt-4 max-md:hidden"
    >
      <p className="mb-2 text-[11px] text-faint">{t("sheetThumbHint")}</p>
      {pages.map((p, k) => {
        const spec = specs[p.spec] ?? specs[0];
        const text = excerpt(sheets[k] ?? []);
        return (
          <button
            key={k}
            draggable={sheets[k]?.length > 0}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move";
              // (Firefox ne commence pas le glisser sans donnée)
              e.dataTransfer.setData("text/plain", String(k + firstNumber));
              setDrag({ from: k, over: k });
            }}
            onDragOver={(e) => {
              if (!drag) return;
              e.preventDefault();
              if (drag.over !== k) setDrag({ ...drag, over: k });
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (drag && drag.from !== k) onMove(drag.from, k);
              setDrag(null);
            }}
            onDragEnd={() => setDrag(null)}
            onClick={() => onPick(k)}
            aria-current={k === current ? "page" : undefined}
            className={`mb-3 block w-full text-left ${drag && drag.over === k && drag.from !== k ? "translate-y-1" : ""}`}
          >
            <span
              className={`block overflow-hidden rounded-[2px] bg-bg p-1.5 text-[6px] leading-[1.35] text-muted shadow-[0_0_0_1px_var(--color-line)] ${
                k === current ? "outline outline-2 outline-accent" : ""
              } ${drag?.from === k ? "opacity-40" : ""}`}
              style={{ aspectRatio: `${spec.width} / ${spec.height}` }}
            >
              {text || <span className="text-faint">{p.continued ? "…" : t("sheetEmpty")}</span>}
            </span>
            <span className="mt-1 block text-center text-[11px] text-faint">{k + firstNumber}</span>
          </button>
        );
      })}
    </nav>
  );
}
