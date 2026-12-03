import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PageLayout } from "../data/pages";
import { bandPreview, PAPER_FORMATS, type Band, type BandContext, type Margins } from "../export/printSettings";
import { MM, movesCss, paginate, sheetOrigin, stageSize, type FlowBlock, type SheetGeometry } from "./sheetLayout";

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

/** Préférence d'affichage, propre à l'appareil : feuilles les unes sous les autres ou côte à côte. */
const COLUMNS_KEY = "nautila.sheetColumns";
export function storedColumns(): 1 | 2 {
  try {
    return localStorage.getItem(COLUMNS_KEY) === "2" ? 2 : 1;
  } catch {
    return 1;
  }
}
export function storeColumns(columns: 1 | 2) {
  try {
    localStorage.setItem(COLUMNS_KEY, String(columns));
  } catch {
    /* préférence non mémorisée */
  }
}

/**
 * Page affichée en feuilles A4 : le titre et l'éditeur forment un seul flux, posé dans la zone de
 * texte de la première feuille ; chaque bloc qui ne tient plus est déplacé sur la feuille suivante.
 * Les marges, l'en-tête et le pied de page (numéros de page compris) sont ceux de l'impression,
 * pour que l'écran ressemble au PDF.
 */
export function SheetStage({
  layout,
  columns,
  margins,
  bands,
  bandsOnFirstPage,
  ctx,
  fontSize,
  onBackgroundClick,
  overlay,
  children,
}: {
  layout: PageLayout;
  columns: 1 | 2;
  /** En millimètres. */
  margins: Margins;
  bands: { header: Band; footer: Band };
  bandsOnFirstPage: boolean;
  ctx: BandContext;
  /** Taille du texte en points (celle de l'impression). */
  fontSize: number;
  /** Clic sur une feuille en dehors du texte. */
  onBackgroundClick: () => void;
  /** Calque posé sur toutes les feuilles (dessins), en pixels de la feuille. */
  overlay?: React.ReactNode;
  children: React.ReactNode;
}) {
  const scope = `sheet-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const size = sheetSize(layout);
  const geometry: SheetGeometry = useMemo(
    () => ({
      ...size,
      margins: {
        top: margins.top * MM,
        right: margins.right * MM,
        bottom: margins.bottom * MM,
        left: margins.left * MM,
      },
      columns,
    }),
    [size.width, size.height, margins.top, margins.right, margins.bottom, margins.left, columns],
  );
  const flow = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  /** Largeur disponible : les feuilles sont réduites pour y tenir (deux A4 côte à côte, téléphone). */
  const [available, setAvailable] = useState(0);
  useLayoutEffect(() => {
    const el = view.current;
    if (!el) return;
    const measure = () => {
      const style = getComputedStyle(el);
      setAvailable(el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const [state, setState] = useState<{ pages: number; css: string }>({ pages: 1, css: "" });

  useLayoutEffect(() => {
    const el = flow.current;
    if (!el) return;
    let frame = 0;
    const run = () => {
      frame = 0;
      const blocks: FlowBlock[] = [];
      for (const node of el.querySelectorAll<HTMLElement>(".bn-editor > .bn-block-group > .bn-block-outer")) {
        const id = node.dataset.id;
        if (id) blocks.push({ id, top: offsetWithin(node, el), height: node.offsetHeight });
      }
      const { pages, moves } = paginate(blocks, geometry);
      const css = movesCss(`.${scope}`, moves);
      setState((prev) => (prev.pages === pages && prev.css === css ? prev : { pages, css }));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(run);
    };
    run();
    const resize = new ResizeObserver(schedule);
    resize.observe(el);
    const mutations = new MutationObserver(schedule);
    mutations.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
    };
  }, [geometry, scope]);

  const stage = stageSize(state.pages, geometry);
  const scale = available > 0 ? Math.min(1, available / stage.width) : 1;
  const m = geometry.margins;
  const band = (b: Band, page: number) =>
    (["left", "center", "right"] as const).map((side) => (
      <span
        key={side}
        className={`min-w-0 flex-1 truncate ${side === "center" ? "text-center" : side === "right" ? "text-right" : ""}`}
      >
        {bandPreview(b[side], ctx, page, state.pages)}
      </span>
    ));

  return (
    <div ref={view} className="sheet-view px-6 pb-16 pt-6 max-md:px-2">
      <style>{state.css}</style>
      <div className="mx-auto" style={{ width: stage.width * scale, height: stage.height * scale }}>
        <div
          className="sheet-stage relative origin-top-left"
          style={{ width: stage.width, height: stage.height, transform: scale < 1 ? `scale(${scale})` : undefined }}
        >
          {Array.from({ length: state.pages }, (_, k) => {
            const origin = sheetOrigin(k, geometry);
            const showBands = k > 0 || bandsOnFirstPage;
            return (
              <div
                key={k}
                aria-hidden
                onMouseDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  e.preventDefault();
                  onBackgroundClick();
                }}
                className="sheet absolute cursor-text bg-bg shadow-[0_0_0_1px_var(--color-line),0_2px_10px_rgba(0,0,0,0.08)]"
                style={{ left: origin.x, top: origin.y, width: geometry.width, height: geometry.height }}
              >
                {showBands && (
                  <>
                    <div
                      className="pointer-events-none absolute flex items-end gap-2 pb-[3mm] text-[8.5pt] leading-none text-faint"
                      style={{ left: m.left, right: m.right, top: 0, height: m.top }}
                    >
                      {band(bands.header, k + 1)}
                    </div>
                    <div
                      className="pointer-events-none absolute flex items-start gap-2 pt-[3mm] text-[8.5pt] leading-none text-faint"
                      style={{ left: m.left, right: m.right, bottom: 0, height: m.bottom }}
                    >
                      {band(bands.footer, k + 1)}
                    </div>
                  </>
                )}
              </div>
            );
          })}
          <div
            ref={flow}
            className={`sheet-flow ${scope} absolute`}
            style={
              {
                left: m.left,
                top: m.top,
                width: geometry.width - m.left - m.right,
                "--page-pad": "0px",
                "--sheet-font": `${fontSize}pt`,
                "--sheet-content-h": `${geometry.height - m.top - m.bottom}px`,
              } as React.CSSProperties
            }
          >
            {children}
          </div>
          {overlay}
        </div>
      </div>
    </div>
  );
}
