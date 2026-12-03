import {
  Check,
  Circle,
  Eraser,
  GripVertical,
  Highlighter,
  Slash,
  MoveUpRight,
  Palette,
  Pen,
  Redo2,
  Shapes,
  Square,
  Trash2,
  Triangle,
  Undo2,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as Y from "yjs";
import { useT } from "../i18n";
import { confirmDialog } from "../views/dialogs";
import {
  arrowHead,
  cleanStroke,
  constrainShape,
  hitStroke,
  INK_COLORS,
  INK_PALETTE,
  INK_WIDTH,
  inkArray,
  inkPath,
  isShape,
  nearestBlock,
  simplify,
  strokeAttrs,
  type InkShape,
  type InkStroke,
  type InkTool,
} from "./ink";

type Box = { x: number; y: number; width: number; height: number };
type Tool = InkTool | "eraser";
/** Trait en cours : points relatifs au calque, accroché à la fin du geste. */
type Live = { tool: InkTool; color: string; points: number[] };

const ERASER_RADIUS = 8;
/** Position de la barre de dessin choisie par l'utilisateur (absente : en bas, au centre). */
const BAR_KEY = "nautila:ink-toolbar";
type BarPos = { x: number; y: number };

function readBarPos(): BarPos | null {
  try {
    const v = JSON.parse(localStorage.getItem(BAR_KEY) ?? "null") as unknown;
    if (v && typeof v === "object" && Number.isFinite((v as BarPos).x) && Number.isFinite((v as BarPos).y))
      return v as BarPos;
  } catch {
    // Valeur abîmée : position par défaut.
  }
  return null;
}

/** Garde la barre entièrement visible. */
function clampBar(pos: BarPos, el: HTMLElement | null): BarPos {
  const w = el?.offsetWidth ?? 0;
  const h = el?.offsetHeight ?? 0;
  return {
    x: Math.round(Math.max(4, Math.min(pos.x, window.innerWidth - w - 4))),
    y: Math.round(Math.max(4, Math.min(pos.y, window.innerHeight - h - 4))),
  };
}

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
    if (!o || Math.abs(o.x - r.x) > 0.5 || Math.abs(o.y - r.y) > 0.5 || Math.abs(o.height - r.height) > 0.5)
      return false;
  }
  return true;
}

function StrokePaths({
  stroke,
  x,
  y,
}: {
  stroke: Pick<InkStroke, "tool" | "color" | "width" | "points">;
  x: number;
  y: number;
}) {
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
    <g
      transform={`translate(${x} ${y})`}
      style={stroke.tool === "highlighter" ? { mixBlendMode: "multiply" } : undefined}
    >
      <path d={inkPath(stroke)} {...common} />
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
  /** Nuancier ou choix des formes, ouvert au-dessus de la barre. */
  const [popup, setPopup] = useState<"palette" | "shapes" | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [barPos, setBarPos] = useState<BarPos | null>(readBarPos);
  const dragBar = useRef<{ dx: number; dy: number; id: number } | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const drawing = useRef<Live | null>(null);
  const erasing = useRef(false);

  const ink = useMemo(() => (doc ? inkArray(doc) : null), [doc]);
  const undo = useMemo(() => (ink ? new Y.UndoManager(ink, { captureTimeout: 0 }) : null), [ink]);
  useEffect(() => () => undo?.destroy(), [undo]);

  useEffect(() => {
    if (!ink) return setStrokes([]);
    const read = () =>
      setStrokes(
        ink
          .toArray()
          .map(cleanStroke)
          .filter((s): s is InkStroke => !!s),
      );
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

  // La barre déplacée reste dans la fenêtre (rotation du téléphone, fenêtre réduite).
  useLayoutEffect(() => {
    if (!active || !barPos) return;
    const fit = () => setBarPos((p) => (p ? clampBar(p, bar.current) : p));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [active, !!barPos]); // eslint-disable-line react-hooks/exhaustive-deps

  const onGripDown = (e: React.PointerEvent<HTMLElement>) => {
    const r = bar.current?.getBoundingClientRect();
    if (!r || e.button > 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragBar.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
    setBarPos({ x: r.left, y: r.top });
  };
  const onGripMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = dragBar.current;
    if (!d || d.id !== e.pointerId) return;
    setBarPos(clampBar({ x: e.clientX - d.dx, y: e.clientY - d.dy }, bar.current));
  };
  const onGripUp = () => {
    if (!dragBar.current) return;
    dragBar.current = null;
    setBarPos((p) => {
      if (p) localStorage.setItem(BAR_KEY, JSON.stringify(p));
      return p;
    });
  };
  /** Double-clic sur la poignée : la barre revient en bas. */
  const resetBar = () => {
    localStorage.removeItem(BAR_KEY);
    setBarPos(null);
  };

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
    let points = d.points;
    if (d.tool === "arrow" || isShape(d.tool)) {
      // Flèche et formes : du point de départ au pointeur (Maj : forme régulière).
      let [x, y] = point(e);
      if (e.shiftKey && isShape(d.tool)) [x, y] = constrainShape(d.tool, points[0], points[1], x, y);
      points = [points[0], points[1], x, y];
    } else {
      const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const ev of events.length ? events : [e.nativeEvent]) {
        const [x, y] = point({ clientX: ev.clientX, clientY: ev.clientY } as React.PointerEvent);
        points = [...points, x, y];
      }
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
    // Flèche ou forme réduite à un clic : rien à dessiner.
    if (d.tool === "arrow" || isShape(d.tool)) {
      if (relative.length < 4) return;
      const w = Math.abs(relative[2] - relative[0]);
      const h = Math.abs(relative[3] - relative[1]);
      if (d.tool === "arrow" || d.tool === "line" ? Math.hypot(w, h) < 4 : w < 4 && h < 4) return;
    }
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
  ];
  const shapes: [InkShape, React.ReactNode, string][] = [
    ["line", <Slash size={17} />, t("drawLine")],
    ["rect", <Square size={17} />, t("drawRect")],
    ["ellipse", <Circle size={17} />, t("drawEllipse")],
    ["triangle", <Triangle size={17} />, t("drawTriangle")],
  ];
  const choose = (id: Tool) => {
    setTool(id);
    // Le surligneur commence en jaune, les autres outils en rouge.
    if (id === "highlighter") setColor(INK_COLORS[4]);
    else if (id !== "eraser" && color === INK_COLORS[4]) setColor(INK_COLORS[0]);
  };
  /** Choisit une couleur ; l'outil gomme repasse au stylo. Un clic dans le nuancier le referme. */
  const pick = (c: string, closePopup: boolean) => {
    setColor(c);
    if (tool === "eraser") setTool("pen");
    if (closePopup) setPopup(null);
  };
  const toggle = (which: "palette" | "shapes") => setPopup((v) => (v === which ? null : which));
  const shapeActive = tool !== "eraser" && isShape(tool);
  const shapeIcon = shapes.find(([id]) => id === tool)?.[1];
  // Barre remontée en haut de l'écran : les fenêtres s'ouvrent en dessous.
  const below = !!barPos && barPos.y < 300;
  const popupPlace = below ? "top-full mt-2" : "bottom-full mb-2";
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
            ref={bar}
            role="toolbar"
            aria-label={t("draw")}
            style={barPos ? { left: barPos.x, top: barPos.y } : undefined}
            className={`no-print fixed z-50 flex w-max max-w-[calc(100vw-1rem)] flex-wrap items-center justify-center gap-0.5 rounded-xl border border-line bg-bg p-1 shadow-lg ${
              barPos ? "" : "bottom-5 left-1/2 -translate-x-1/2"
            }`}
          >
            {popup === "palette" && (
              <div
                role="group"
                aria-label={t("drawMoreColors")}
                className={`nt-pop absolute left-1/2 w-[232px] -translate-x-1/2 rounded-xl border border-line bg-bg p-2 shadow-lg ${popupPlace}`}
              >
                {" "}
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
            {popup === "shapes" && (
              <div
                role="group"
                aria-label={t("drawShapes")}
                className={`nt-pop absolute left-1/2 w-max -translate-x-1/2 rounded-xl border border-line bg-bg p-1 shadow-lg ${popupPlace}`}
              >
                <div className="flex gap-0.5">
                  {shapes.map(([id, icon, label]) => (
                    <button
                      key={id}
                      title={label}
                      aria-label={label}
                      aria-pressed={tool === id}
                      onClick={() => {
                        choose(id);
                        setPopup(null);
                      }}
                      className={`grid size-10 place-items-center rounded-md text-muted hover:bg-hover ${tool === id ? "bg-hover text-fg" : ""}`}
                    >
                      {icon}
                    </button>
                  ))}
                </div>
                <p className="px-2 pt-1 pb-0.5 text-center text-xs text-muted [@media(pointer:coarse)]:hidden">
                  {t("drawShapesHint")}
                </p>
              </div>
            )}
            {/* Poignée : on fait glisser la barre où l'on veut ; double-clic pour la remettre en bas. */}
            <span
              role="button"
              tabIndex={-1}
              title={t("drawMoveBar")}
              aria-label={t("drawMoveBar")}
              onPointerDown={onGripDown}
              onPointerMove={onGripMove}
              onPointerUp={onGripUp}
              onPointerCancel={onGripUp}
              onDoubleClick={resetBar}
              className="grid h-8 w-6 cursor-grab touch-none place-items-center rounded-md text-muted hover:bg-hover active:cursor-grabbing"
            >
              <GripVertical size={16} />
            </span>
            {tools.map(([id, icon, label]) => (
              <button
                key={id}
                title={label}
                aria-label={label}
                aria-pressed={tool === id}
                onClick={() => choose(id)}
                className={`${button} ${tool === id ? "bg-hover text-fg" : ""}`}
              >
                {icon}
              </button>
            ))}
            {/* Formes : la dernière choisie est montrée sur le bouton. */}
            <button
              title={t("drawShapes")}
              aria-label={t("drawShapes")}
              aria-expanded={popup === "shapes"}
              aria-pressed={shapeActive}
              onClick={() => toggle("shapes")}
              className={`${button} ${shapeActive || popup === "shapes" ? "bg-hover text-fg" : ""}`}
            >
              {shapeActive ? shapeIcon : <Shapes size={17} />}
            </button>
            <button
              title={t("drawEraser")}
              aria-label={t("drawEraser")}
              aria-pressed={tool === "eraser"}
              onClick={() => choose("eraser")}
              className={`${button} ${tool === "eraser" ? "bg-hover text-fg" : ""}`}
            >
              <Eraser size={17} />
            </button>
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
              aria-expanded={popup === "palette"}
              onClick={() => toggle("palette")}
              className={`${button} ${popup === "palette" ? "bg-hover" : ""}`}
            >
              {(INK_COLORS as readonly string[]).includes(color) ? (
                <Palette size={17} />
              ) : (
                <span
                  className="size-4 rounded-full ring-2 ring-accent ring-offset-2 ring-offset-bg"
                  style={{ background: color }}
                />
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
