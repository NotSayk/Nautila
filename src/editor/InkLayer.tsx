import { Check, Eraser, Highlighter, MoveUpRight, Palette, Pen, Redo2, Trash2, Undo2 } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as Y from "yjs";
import { useT } from "../i18n";
import { confirmDialog } from "../views/dialogs";
import {
  arrowHead,
  cleanStroke,
  hitStroke,
  INK_COLORS,
  INK_PALETTE,
  INK_WIDTH,
  inkArray,
  nearestBlock,
  simplify,
  strokeAttrs,
  strokePath,
  type InkStroke,
  type InkTool,
} from "./ink";

type Box = { x: number; y: number; width: number; height: number };
type Tool = InkTool | "eraser";
/** Trait en cours : points relatifs au calque, accroché à la fin du geste. */
type Live = { tool: InkTool; color: string; points: number[] };

const ERASER_RADIUS = 8;

/** Position des blocs de premier niveau, relative au calque (sans l'échelle d'affichage des feuilles). */
function measureBlocks(layer: Element): Map<string, Box> {
  const out = new Map<string, Box>();
  const host = layer.parentElement;
  const editor = host?.querySelector(".bn-editor");
  if (!host || !editor) return out;
  const origin = layer.getBoundingClientRect();
  const scale = (layer as HTMLElement).offsetWidth ? origin.width / (layer as HTMLElement).offsetWidth : 1;
  for (const el of editor.querySelectorAll<HTMLElement>(":scope > .bn-block-group > .bn-block-outer")) {
    const id = el.dataset.id;
    if (!id) continue;
    const r = el.getBoundingClientRect();
    out.set(id, {
      x: (r.left - origin.left) / scale,
      y: (r.top - origin.top) / scale,
      width: r.width / scale,
      height: r.height / scale,
    });
  }
  return out;
}

function sameLayout(a: Map<string, Box>, b: Map<string, Box>) {
  if (a.size !== b.size) return false;
  for (const [id, r] of a) {
    const o = b.get(id);
    if (!o || Math.abs(o.x - r.x) > 0.5 || Math.abs(o.y - r.y) > 0.5 || Math.abs(o.height - r.height) > 0.5) return false;
  }
  return true;
}

function StrokePaths({ stroke, x, y }: { stroke: Pick<InkStroke, "tool" | "color" | "width" | "points">; x: number; y: number }) {
  const a = strokeAttrs(stroke as InkStroke);
  const common = {
    fill: "none",
    stroke: a.stroke,
    strokeWidth: a.strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    opacity: a.opacity,
  };
  return (
    <g transform={`translate(${x} ${y})`} style={stroke.tool === "highlighter" ? { mixBlendMode: "multiply" } : undefined}>
      <path d={strokePath(stroke.points)} {...common} />
      {stroke.tool === "arrow" && <path d={arrowHead(stroke.points, stroke.width)} {...common} />}
    </g>
  );
}

/**
 * Calque de dessin posé sur le texte (page libre ou feuilles). Hors du mode dessin, il laisse passer
 * clics et sélection ; en mode dessin, il reçoit le stylet, la souris ou le doigt.
 */
export function InkLayer({ doc, active, onDone }: { doc: Y.Doc | null; active: boolean; onDone: () => void }) {
  const t = useT();
  const layer = useRef<SVGSVGElement>(null);
  const [strokes, setStrokes] = useState<InkStroke[]>([]);
  const [layout, setLayout] = useState<Map<string, Box>>(new Map());
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState<string>(INK_COLORS[0]);
  /** Nuancier ouvert au-dessus de la barre. */
  const [palette, setPalette] = useState(false);
  const [live, setLive] = useState<Live | null>(null);
  const drawing = useRef<Live | null>(null);
  const erasing = useRef(false);

  const ink = useMemo(() => (doc ? inkArray(doc) : null), [doc]);
  const undo = useMemo(() => (ink ? new Y.UndoManager(ink, { captureTimeout: 0 }) : null), [ink]);
  useEffect(() => () => undo?.destroy(), [undo]);

  useEffect(() => {
    if (!ink) return setStrokes([]);
    const read = () => setStrokes(ink.toArray().map(cleanStroke).filter((s): s is InkStroke => !!s));
    read();
    ink.observe(read);
    return () => ink.unobserve(read);
  }, [ink]);

  // Positions des blocs : suivies tant que la page a des traits (ou en mode dessin).
  const tracking = active || strokes.length > 0;
  useLayoutEffect(() => {
    const el = layer.current;
    const host = el?.parentElement;
    if (!el || !host || !tracking) return;
    let frame = 0;
    const run = () => {
      frame = 0;
      const next = measureBlocks(el);
      setLayout((prev) => (sameLayout(prev, next) ? prev : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(run);
    };
    run();
    const resize = new ResizeObserver(schedule);
    resize.observe(host);
    // Les feuilles déplacent les blocs par une feuille de style, en dehors de l'éditeur.
    const watched = host.closest(".sheet-view") ?? host;
    const mutations = new MutationObserver(schedule);
    mutations.observe(watched, { childList: true, subtree: true, characterData: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [tracking]);

  // Ctrl+Z en mode dessin : annule le dernier trait, pas la dernière frappe.
  useEffect(() => {
    if (!active || !undo) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onDone();
        return;
      }
      const key = e.key.toLowerCase();
      if (!(e.ctrlKey || e.metaKey) || (key !== "z" && key !== "y")) return;
      e.preventDefault();
      e.stopPropagation();
      if (key === "y" || e.shiftKey) undo.redo();
      else undo.undo();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active, undo, onDone]);

  /** Point du pointeur, en pixels du calque (avant mise à l'échelle). */
  const point = (e: React.PointerEvent) => {
    const el = layer.current!;
    const r = el.getBoundingClientRect();
    const scale = el.clientWidth ? r.width / el.clientWidth : 1;
    return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale] as const;
  };

  const eraseAt = (x: number, y: number) => {
    if (!ink) return;
    const hit: number[] = [];
    ink.toArray().forEach((raw, i) => {
      const s = cleanStroke(raw);
      const box = s && layout.get(s.block);
      if (s && box && hitStroke(s, x - box.x, y - box.y, ERASER_RADIUS)) hit.push(i);
    });
    if (hit.length) ink.doc?.transact(() => hit.reverse().forEach((i) => ink.delete(i, 1)));
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!active || e.button > 0) return;
    e.preventDefault();
    layer.current?.setPointerCapture(e.pointerId);
    const [x, y] = point(e);
    if (tool === "eraser") {
      erasing.current = true;
      eraseAt(x, y);
      return;
    }
    drawing.current = { tool, color, points: [x, y] };
    setLive(drawing.current);
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (erasing.current) {
      const [x, y] = point(e);
      eraseAt(x, y);
      return;
    }
    const d = drawing.current;
    if (!d) return;
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
    const list = events.length ? events : [e.nativeEvent];
    let points = d.points;
    for (const ev of list) {
      const [x, y] = point({ clientX: ev.clientX, clientY: ev.clientY } as React.PointerEvent);
      // Flèche : un segment droit, du point de départ au pointeur.
      points = d.tool === "arrow" ? [points[0], points[1], x, y] : [...points, x, y];
    }
    drawing.current = { ...d, points };
    setLive(drawing.current);
  };

  const onPointerUp = () => {
    erasing.current = false;
    const d = drawing.current;
    drawing.current = null;
    setLive(null);
    if (!d || !ink) return;
    // Accroché au bloc le plus proche du point de départ.
    const anchor = nearestBlock(layout.entries(), d.points[0], d.points[1]);
    if (!anchor) return;
    const [block, box] = anchor;
    const relative = d.points.map((v, i) => (i % 2 ? v - box.y : v - box.x));
    const stroke: InkStroke = {
      id: crypto.randomUUID(),
      block,
      tool: d.tool,
      color: d.color,
      width: INK_WIDTH[d.tool],
      points: simplify(relative),
    };
    // Flèche réduite à un clic : rien à dessiner.
    if (d.tool === "arrow" && Math.hypot(relative[2] - relative[0], relative[3] - relative[1]) < 4) return;
    ink.push([stroke]);
  };

  const clearAll = async () => {
    if (!ink || !ink.length) return;
    if (!(await confirmDialog({ message: t("drawClearConfirm"), confirmLabel: t("drawClear"), danger: true }))) return;
    ink.delete(0, ink.length);
  };

  const tools: [Tool, React.ReactNode, string][] = [
    ["pen", <Pen size={17} />, t("drawPen")],
    ["highlighter", <Highlighter size={17} />, t("drawHighlighter")],
    ["arrow", <MoveUpRight size={17} />, t("drawArrow")],
    ["eraser", <Eraser size={17} />, t("drawEraser")],
  ];
  /** Choisit une couleur ; l'outil gomme repasse au stylo. Un clic dans le nuancier le referme. */
  const pick = (c: string, closePalette: boolean) => {
    setColor(c);
    if (tool === "eraser") setTool("pen");
    if (closePalette) setPalette(false);
  };
  const button = "grid size-8 place-items-center rounded-md text-muted hover:bg-hover disabled:opacity-40";

  return (
    <>
      <svg
        ref={layer}
        aria-hidden={!active}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className={`ink-layer absolute inset-0 z-[5] size-full overflow-visible ${
          active ? `touch-none ${tool === "eraser" ? "cursor-cell" : "cursor-crosshair"}` : "pointer-events-none"
        }`}
      >
        {strokes.map((s) => {
          const box = layout.get(s.block);
          return box ? <StrokePaths key={s.id} stroke={s} x={box.x} y={box.y} /> : null;
        })}
        {live && <StrokePaths stroke={{ ...live, width: INK_WIDTH[live.tool] }} x={0} y={0} />}
      </svg>
      {active &&
        createPortal(
          <div
            role="toolbar"
            aria-label={t("draw")}
            className="no-print fixed bottom-5 left-1/2 z-50 flex w-max max-w-[calc(100vw-1rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-0.5 rounded-xl border border-line bg-bg p-1 shadow-lg"
          >
            {palette && (
              <div
                role="group"
                aria-label={t("drawMoreColors")}
                className="nt-pop absolute bottom-full left-1/2 mb-2 w-[232px] -translate-x-1/2 rounded-xl border border-line bg-bg p-2 shadow-lg"
              >
                <div className="grid grid-cols-5 gap-1">
                  {INK_PALETTE.map((c) => (
                    <button
                      key={c}
                      title={c}
                      aria-label={`${t("drawColor")} ${c}`}
                      aria-pressed={color === c}
                      onClick={() => pick(c, true)}
                      className="grid size-10 place-items-center rounded-md hover:bg-hover"
                    >
                      <span
                        className={`size-6 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.12)] transition-transform hover:scale-110 ${
                          color === c ? "ring-2 ring-accent ring-offset-2 ring-offset-bg" : ""
                        }`}
                        style={{ background: c }}
                      />
                    </button>
                  ))}
                </div>
                <label className="mt-2 flex h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm text-muted hover:bg-hover">
                  <span
                    className="size-6 rounded-full bg-[conic-gradient(red,yellow,lime,cyan,blue,magenta,red)]"
                    aria-hidden
                  />
                  {t("drawCustomColor")}
                  <input
                    type="color"
                    value={/^#[0-9a-f]{6}$/i.test(color) ? color : "#000000"}
                    onChange={(e) => pick(e.target.value, false)}
                    className="ml-auto h-6 w-8 cursor-pointer rounded border-0 bg-transparent p-0"
                  />
                </label>
              </div>
            )}
            {tools.map(([id, icon, label]) => (
              <button
                key={id}
                title={label}
                aria-label={label}
                aria-pressed={tool === id}
                onClick={() => {
                  setTool(id);
                  // Le surligneur commence en jaune, le stylo et la flèche en rouge.
                  if (id === "highlighter") setColor(INK_COLORS[4]);
                  else if (id !== "eraser" && color === INK_COLORS[4]) setColor(INK_COLORS[0]);
                }}
                className={`${button} ${tool === id ? "bg-hover text-fg" : ""}`}
              >
                {icon}
              </button>
            ))}
            <span className="mx-1 h-5 w-px bg-line" />
            {INK_COLORS.map((c) => (
              <button
                key={c}
                title={t("drawColor")}
                aria-label={`${t("drawColor")} ${c}`}
                aria-pressed={color === c}
                onClick={() => pick(c, true)}
                className="grid size-8 place-items-center rounded-md hover:bg-hover"
              >
                <span
                  className={`size-4 rounded-full ${color === c ? "ring-2 ring-accent ring-offset-2 ring-offset-bg" : ""}`}
                  style={{ background: c }}
                />
              </button>
            ))}
            {/* Plus de couleurs : la pastille montre la couleur choisie dans le nuancier. */}
            <button
              title={t("drawMoreColors")}
              aria-label={t("drawMoreColors")}
              aria-expanded={palette}
              onClick={() => setPalette((v) => !v)}
              className={`${button} ${palette ? "bg-hover" : ""}`}
            >
              {(INK_COLORS as readonly string[]).includes(color) ? (
                <Palette size={17} />
              ) : (
                <span className="size-4 rounded-full ring-2 ring-accent ring-offset-2 ring-offset-bg" style={{ background: color }} />
              )}
            </button>
            <span className="mx-1 h-5 w-px bg-line max-sm:hidden" />
            <button title={t("drawUndo")} aria-label={t("drawUndo")} onClick={() => undo?.undo()} className={button}>
              <Undo2 size={17} />
            </button>
            <button title={t("drawRedo")} aria-label={t("drawRedo")} onClick={() => undo?.redo()} className={button}>
              <Redo2 size={17} />
            </button>
            <button
              title={t("drawClear")}
              aria-label={t("drawClear")}
              disabled={strokes.length === 0}
              onClick={() => void clearAll()}
              className={button}
            >
              <Trash2 size={17} />
            </button>
            <button
              onClick={onDone}
              className="ml-1 flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-sm font-medium text-white hover:brightness-95"
            >
              <Check size={16} />
              {t("drawDone")}
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
