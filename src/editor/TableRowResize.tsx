import { EMPTY_CELL_WIDTH } from "@blocknote/core";
import { TableHandlesExtension } from "@blocknote/core/extensions";
import { useBlockNoteEditor, useComponentsContext, useExtension, useExtensionState } from "@blocknote/react";
import type { ExtendButtonProps } from "@blocknote/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import type { NautilaEditor } from "./schema";
import { rowHeightCss, setRowHeight } from "./tableRows";

/**
 * Hauteur des lignes d'un tableau : on tire le bord du bas d'une ligne (comme dans Google Docs),
 * ou le « + » sous le tableau, qui agrandit alors la dernière ligne au lieu d'en ajouter. Un
 * double-clic sur le bord rend à la ligne sa hauteur naturelle. Les hauteurs sont gardées dans la
 * propriété `rowHeights` du bloc (voir tableRows.ts) et appliquées par une feuille de style.
 */

type Block = { id: string; type: string; props?: Record<string, unknown>; children?: Block[] };

/** Tableaux du document, blocs imbriqués et colonnes compris. */
function tables(blocks: Block[], out: Block[] = []): Block[] {
  for (const b of blocks) {
    if (b.type === "table") out.push(b);
    if (b.children?.length) tables(b.children, out);
  }
  return out;
}

/**
 * Les poignées et les « + » du tableau sont placés par BlockNote d'après la taille du tableau, relevée
 * à chaque modification de l'éditeur : une transaction vide les replace quand une hauteur change.
 */
function refreshTableHandles(editor: NautilaEditor) {
  const view = editor.prosemirrorView;
  if (view && !view.isDestroyed) view.dispatch(view.state.tr.setMeta("addToHistory", false));
}

/** Après un redimensionnement, l'éditeur a le clavier : Ctrl Z l'annule tout de suite. */
function focusEditor(editor: NautilaEditor) {
  const view = editor.prosemirrorView;
  if (view && !view.isDestroyed && !view.hasFocus()) view.focus();
}

/**
 * Nombre de colonnes ajoutées pour un écart donné (en largeurs de cellule vide), arrondi avec une
 * marge pour ne pas hésiter entre deux valeurs (même règle que BlockNote).
 */
function snapCount(x: number, margin = 0.3) {
  const low = Math.floor(x) + margin;
  const high = Math.ceil(x) - margin;
  return x >= low && x <= high ? Math.round(x) : x < low ? Math.floor(x) : Math.ceil(x);
}

/** Distance (px à l'écran) en dessous de laquelle le pointeur « tient » le bord d'une ligne. */
const GRIP = 5;

type Edge = { tr: HTMLTableRowElement; index: number; blockId: string };

function edgeAt(target: EventTarget | null, y: number): Edge | null {
  const cell = (target as Element | null)?.closest?.("td, th");
  const tr = cell?.parentElement;
  if (!cell || !(tr instanceof HTMLTableRowElement)) return null;
  if (!cell.closest('.bn-block-content[data-content-type="table"]')) return null;
  const rect = cell.getBoundingClientRect();
  let row: HTMLTableRowElement | null = null;
  if (rect.bottom - y <= GRIP) row = tr;
  else if (y - rect.top <= GRIP - 2 && tr.previousElementSibling instanceof HTMLTableRowElement)
    row = tr.previousElementSibling;
  const blockId = cell.closest(".bn-block-outer")?.getAttribute("data-id");
  if (!row || !blockId) return null;
  return { tr: row, index: [...row.parentElement!.children].indexOf(row), blockId };
}

/** Feuille de style des lignes en train d'être tirées (avant l'enregistrement dans le bloc). */
let liveStyle: HTMLStyleElement | null = null;
const live = (css: string) => {
  if (!liveStyle) {
    liveStyle = document.createElement("style");
    document.head.append(liveStyle);
  }
  liveStyle.textContent = css;
};

/** Trait sous la ligne visée, pour montrer ce qu'on va tirer. */
let marker: HTMLDivElement | null = null;
function showMarker(tr: HTMLTableRowElement | null) {
  if (!tr) {
    marker?.remove();
    marker = null;
    return;
  }
  if (!marker) {
    marker = document.createElement("div");
    marker.className = "nt-row-marker";
    document.body.append(marker);
  }
  const row = tr.getBoundingClientRect();
  const table = tr.closest("table")!.getBoundingClientRect();
  Object.assign(marker.style, {
    left: `${table.left}px`,
    width: `${table.width}px`,
    top: `${row.bottom - 1}px`,
  });
}

/**
 * Tire la ligne `edge` depuis l'ordonnée `startY` ; à la fin, `onDone(moved)` (la hauteur est déjà
 * enregistrée si le pointeur a bougé).
 */
export function dragRow(editor: NautilaEditor, edge: Edge, startY: number, onDone?: (moved: boolean) => void) {
  // Feuilles A4 zoomées : l'écart à l'écran est ramené à la taille réelle.
  const scale = edge.tr.getBoundingClientRect().height / (edge.tr.offsetHeight || 1) || 1;
  const startHeight = edge.tr.offsetHeight;
  let height = startHeight;
  let moved = false;
  document.documentElement.classList.add("nt-row-resizing");
  const move = (e: PointerEvent) => {
    // Relâchement perdu (bouton redessiné, fenêtre quittée…) : le glisser s'arrête là.
    if (!(e.buttons & 1)) return up();
    if (!moved && Math.abs(e.clientY - startY) < 3) return;
    moved = true;
    height = Math.max(1, Math.round(startHeight + (e.clientY - startY) / scale));
    live(rowHeightCss([{ id: edge.blockId, rowHeights: setRowHeight("", edge.index, height) }]));
    showMarker(edge.tr);
    refreshTableHandles(editor);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    document.documentElement.classList.remove("nt-row-resizing");
    showMarker(null);
    if (moved) {
      const block = editor.getBlock(edge.blockId);
      if (block)
        editor.updateBlock(block, {
          props: { rowHeights: setRowHeight((block.props as Record<string, unknown>).rowHeights, edge.index, height) },
        } as never);
      focusEditor(editor);
    }
    live("");
    refreshTableHandles(editor);
    onDone?.(moved);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

/** Hauteurs enregistrées, et le glisser du bord des lignes dans l'éditeur. */
export function TableRowHeights({ editor, editable }: { editor: NautilaEditor; editable: boolean }) {
  const [css, setCss] = useState("");
  useEffect(() => {
    const update = () =>
      setCss(
        rowHeightCss(tables(editor.document as Block[]).map((b) => ({ id: b.id, rowHeights: b.props?.rowHeights }))),
      );
    update();
    return editor.onChange(update);
  }, [editor]);
  // Hauteurs appliquées : les « + » et les poignées suivent le nouveau bas du tableau.
  useLayoutEffect(() => refreshTableHandles(editor), [css, editor]);

  useEffect(() => {
    const root = editor.prosemirrorView?.dom as HTMLElement | undefined;
    if (!root || !editable) return;
    let hover: Edge | null = null;
    const onMove = (e: PointerEvent) => {
      if (e.buttons || document.documentElement.classList.contains("nt-row-resizing")) return;
      hover = edgeAt(e.target, e.clientY);
      root.classList.toggle("nt-row-resize", !!hover);
      showMarker(hover?.tr ?? null);
    };
    const onLeave = () => {
      hover = null;
      root.classList.remove("nt-row-resize");
      showMarker(null);
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const edge = edgeAt(e.target, e.clientY);
      if (!edge) return;
      // Pas de sélection de texte ni de redimensionnement de colonne.
      e.preventDefault();
      e.stopPropagation();
      dragRow(editor, edge, e.clientY);
    };
    const onDouble = (e: MouseEvent) => {
      const edge = edgeAt(e.target, e.clientY);
      const block = edge && editor.getBlock(edge.blockId);
      if (!edge || !block) return;
      e.preventDefault();
      e.stopPropagation();
      editor.updateBlock(block, {
        props: { rowHeights: setRowHeight((block.props as Record<string, unknown>).rowHeights, edge.index, null) },
      } as never);
      focusEditor(editor);
    };
    // Colonnes (redimensionnées par prosemirror-tables) : sur une feuille réduite ou zoomée, l'écart
    // du pointeur est ramené à la taille réelle, pour que le bord suive la souris. Pendant le glisser,
    // les mouvements reçus sont remplacés par des copies corrigées.
    const copies = new WeakSet<Event>();
    let stopColumn: (() => void) | null = null;
    const onColumnDown = (e: MouseEvent) => {
      if (e.button !== 0 || !root.classList.contains("resize-cursor")) return;
      window.addEventListener("mouseup", () => setTimeout(() => focusEditor(editor)), { once: true });
      const cell = (e.target as Element | null)?.closest?.("td, th") as HTMLElement | null;
      const scale = cell && cell.offsetWidth ? cell.getBoundingClientRect().width / cell.offsetWidth : 1;
      if (!cell || Math.abs(scale - 1) < 0.01) return;
      const startX = e.clientX;
      const remap = (ev: MouseEvent) => {
        if (copies.has(ev)) return;
        ev.stopImmediatePropagation();
        const copy = new MouseEvent(ev.type, {
          clientX: startX + (ev.clientX - startX) / scale,
          clientY: ev.clientY,
          screenX: ev.screenX,
          screenY: ev.screenY,
          button: ev.button,
          buttons: ev.buttons,
        });
        copies.add(copy);
        window.dispatchEvent(copy);
        if (ev.type === "mouseup") stopColumn?.();
      };
      stopColumn?.();
      window.addEventListener("mousemove", remap, true);
      window.addEventListener("mouseup", remap, true);
      stopColumn = () => {
        window.removeEventListener("mousemove", remap, true);
        window.removeEventListener("mouseup", remap, true);
        stopColumn = null;
      };
    };
    root.addEventListener("mousedown", onColumnDown, true);
    root.addEventListener("pointermove", onMove);
    root.addEventListener("pointerleave", onLeave);
    root.addEventListener("pointerdown", onDown, true);
    root.addEventListener("dblclick", onDouble, true);
    // Le texte qui défile sous le pointeur déplace la ligne visée.
    const onScroll = () => hover && showMarker(hover.tr);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      root.removeEventListener("mousedown", onColumnDown, true);
      stopColumn?.();
      root.removeEventListener("pointermove", onMove);
      root.removeEventListener("pointerleave", onLeave);
      root.removeEventListener("pointerdown", onDown, true);
      root.removeEventListener("dblclick", onDouble, true);
      window.removeEventListener("scroll", onScroll, true);
      onLeave();
    };
  }, [editor, editable]);

  return <style>{css}</style>;
}

/**
 * « + » des tableaux : celui de droite ajoute des colonnes (comme dans BlockNote) ; celui du bas
 * ajoute une ligne d'un clic, mais tiré vers le bas, il agrandit la dernière ligne.
 */
export function TableExtendButton(props: ExtendButtonProps) {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor() as unknown as NautilaEditor;
  const tableHandles = useExtension(TableHandlesExtension);
  const block = useExtensionState(TableHandlesExtension, { selector: (state) => state?.block });
  const wrapper = useRef<HTMLDivElement>(null);
  // Tableau coupé entre deux feuilles : ses dernières rangées sont déplacées (transform) et BlockNote
  // place le « + » sous le cadre du tableau, au milieu d'elles. Il descend sous la vraie dernière rangée.
  useLayoutEffect(() => {
    const button = wrapper.current?.firstElementChild as HTMLElement | null;
    if (!button || props.orientation === "addOrRemoveColumns") return;
    const outer =
      block && editor.prosemirrorView?.dom.querySelector(`.bn-block-outer[data-id="${CSS.escape(block.id)}"]`);
    const tbody = outer?.querySelector<HTMLElement>("table > tbody");
    const last = tbody?.lastElementChild;
    const scale = tbody && tbody.offsetHeight ? tbody.getBoundingClientRect().height / tbody.offsetHeight : 1;
    const shift =
      tbody && last ? (last.getBoundingClientRect().bottom - tbody.getBoundingClientRect().bottom) / (scale || 1) : 0;
    button.style.translate = shift > 0.5 ? `0 ${Math.round(shift)}px` : "";
  });
  if (!editor.isEditable) return null;
  const columns = props.orientation === "addOrRemoveColumns";

  // Colonnes : un clic en ajoute une ; tiré, le « + » en ajoute ou en retire (les vides) au fil du
  // pointeur, comme dans BlockNote, mais avec des événements « pointer » (sous Firefox, le bouton de
  // BlockNote perdait le relâchement quand il était redessiné pendant le glisser, et gardait
  // les poignées figées) et à l'échelle de la feuille.
  const onColumnsDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !block) return;
    const start = editor.getBlock(block.id) as typeof block | undefined;
    if (!start || start.type !== "table") return;
    const outer = editor.prosemirrorView.dom.querySelector(`.bn-block-outer[data-id="${CSS.escape(block.id)}"]`);
    const table = outer?.querySelector<HTMLElement>("table");
    const scale = table && table.offsetWidth ? table.getBoundingClientRect().width / table.offsetWidth || 1 : 1;
    const cropped = tableHandles.cropEmptyRowsOrColumns(start, "columns");
    const original = start.content.rows[0]?.cells.length ?? 0;
    const kept = cropped[0]?.cells.length ?? 0;
    const startX = e.clientX;
    let moved = false;
    // Le bouton peut être redessiné pendant le glisser : la page entière garde le pointeur.
    const holder = document.documentElement;
    try {
      holder.setPointerCapture(e.pointerId);
    } catch {
      // (pointeur déjà relâché)
    }
    tableHandles.freezeHandles();
    props.hideOtherElements(true);
    const move = (ev: PointerEvent) => {
      if (!(ev.buttons & 1)) return up();
      const dx = (ev.clientX - startX) / scale;
      if (!moved && Math.abs(dx) < 3) return;
      moved = true;
      const wanted = original + snapCount(dx / EMPTY_CELL_WIDTH);
      const current = editor.getBlock(block.id) as typeof block | undefined;
      if (!current || current.type !== "table" || wanted < kept || wanted <= 0) return;
      if (wanted === (current.content.rows[0]?.cells.length ?? 0)) return;
      const rows = tableHandles.addRowsOrColumns(
        { ...start, content: { ...start.content, rows: cropped } },
        "columns",
        wanted - kept,
      );
      editor.updateBlock(current, { type: "table", content: { ...current.content, rows } } as never);
      editor.setTextCursorPosition(current.id);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (holder.hasPointerCapture(e.pointerId)) holder.releasePointerCapture(e.pointerId);
      props.hideOtherElements(false);
      tableHandles.unfreezeHandles();
      const current = editor.getBlock(block.id) as typeof block | undefined;
      if (!moved && current?.type === "table")
        editor.updateBlock(current, {
          type: "table",
          content: { ...current.content, rows: tableHandles.addRowsOrColumns(current, "columns", 1) },
        } as never);
      focusEditor(editor);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (columns) return onColumnsDown(e);
    if (e.button !== 0 || !block) return;
    e.preventDefault();
    const outer = editor.prosemirrorView.dom.querySelector(`.bn-block-outer[data-id="${CSS.escape(block.id)}"]`);
    const rows = outer?.querySelectorAll<HTMLTableRowElement>(":scope > .bn-block > .bn-block-content tr");
    const tr = rows?.[rows.length - 1];
    if (!tr) return;
    tableHandles.freezeHandles();
    props.hideOtherElements(true);
    dragRow(editor, { tr, index: rows.length - 1, blockId: block.id }, e.clientY, (moved) => {
      props.hideOtherElements(false);
      tableHandles.unfreezeHandles();
      const current = editor.getBlock(block.id) as typeof block | undefined;
      // Un simple clic : une ligne de plus.
      if (!moved && current)
        editor.updateBlock(current, {
          type: "table",
          content: { ...current.content, rows: tableHandles.addRowsOrColumns(current, "rows", 1) },
        } as never);
    });
  };

  return (
    // (display: contents : l'enveloppe ne sert qu'à recevoir le pointeur, sans changer la mise en page.)
    // (Colonnes : c'est mousedown qui est annulé, pas pointerdown, qui couperait les événements souris
    // dont BlockNote se sert jusqu'au relâchement, et celui-ci peut se perdre.)
    <div
      ref={wrapper}
      className="contents"
      onPointerDown={onPointerDown}
      onMouseDown={(e) => columns && e.preventDefault()}
    >
      <Components.TableHandle.ExtendButton
        className={
          columns
            ? "bn-extend-button bn-extend-button-add-remove-columns"
            : "bn-extend-button bn-extend-button-add-remove-rows nt-row-extend"
        }
        onClick={() => {}}
        onMouseDown={() => {}}
      >
        <Plus size={16} />
      </Components.TableHandle.ExtendButton>
    </div>
  );
}
