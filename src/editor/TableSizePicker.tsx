import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { Popover } from "../views/common";
import { gridSize, MAX_TABLE_SIZE as MAX } from "./tableRows";

/**
 * Choix de la taille d'un nouveau tableau (comme dans Google Docs) : survoler la grille, puis
 * cliquer ; au clavier, les flèches puis Entrée.
 */
export function TableSizePicker({
  anchor,
  onPick,
  onClose,
}: {
  anchor: DOMRect;
  onPick: (rows: number, cols: number) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [size, setSize] = useState({ rows: 2, cols: 3 });
  const grid = gridSize(size);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const move = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (move) {
      e.preventDefault();
      setSize((s) => ({
        rows: Math.min(MAX, Math.max(1, s.rows + move[0])),
        cols: Math.min(MAX, Math.max(1, s.cols + move[1])),
      }));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onPick(size.rows, size.cols);
    }
  };

  const cell = 18;
  return (
    <Popover anchor={anchor} onClose={onClose} width={grid.cols * (cell + 3) + 14}>
      <div
        ref={ref}
        tabIndex={0}
        role="grid"
        aria-label={t("tableSize")}
        onKeyDown={onKeyDown}
        className="p-1.5 outline-none focus-visible:outline-none"
      >
        <div
          className="grid gap-[3px]"
          style={{ gridTemplateColumns: `repeat(${grid.cols}, ${cell}px)` }}
          // Le doigt glisse sur la grille : la case sous le doigt devient la taille choisie.
          onPointerMove={(e) => {
            const target = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
            const r = Number(target?.dataset.row);
            const c = Number(target?.dataset.col);
            if (r && c && (r !== size.rows || c !== size.cols)) setSize({ rows: r, cols: c });
          }}
        >
          {Array.from({ length: grid.rows * grid.cols }, (_, i) => {
            const r = Math.floor(i / grid.cols) + 1;
            const c = (i % grid.cols) + 1;
            const on = r <= size.rows && c <= size.cols;
            return (
              <button
                key={i}
                type="button"
                tabIndex={-1}
                data-row={r}
                data-col={c}
                aria-label={`${c} × ${r}`}
                onClick={() => onPick(r, c)}
                style={{ width: cell, height: cell }}
                className={`rounded-[3px] border ${on ? "border-accent bg-accent/25" : "border-line bg-bg"}`}
              />
            );
          })}
        </div>
        <div className="mt-1.5 text-center text-xs text-muted tabular-nums" aria-live="polite">
          {size.cols} × {size.rows}
        </div>
      </div>
    </Popover>
  );
}
