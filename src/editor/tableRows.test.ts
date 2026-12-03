import { describe, expect, it } from "vitest";
import {
  emptyRows,
  formatRowHeights,
  gridSize,
  MIN_ROW_HEIGHT,
  parseRowHeights,
  rowHeightCss,
  setRowHeight,
} from "./tableRows";

describe("hauteur des lignes d'un tableau", () => {
  it("lit et écrit la propriété", () => {
    expect(parseRowHeights("")).toEqual([]);
    expect(parseRowHeights(undefined)).toEqual([]);
    expect(parseRowHeights("40,,abc,-3,80.4")).toEqual([40, null, null, null, 80]);
    expect(formatRowHeights([40, null, 80, null, null])).toBe("40,,80");
    expect(formatRowHeights([null, null])).toBe("");
  });

  it("règle une ligne, sans descendre sous la hauteur minimale", () => {
    expect(setRowHeight("", 2, 60)).toBe(",,60");
    expect(setRowHeight(",,60", 0, 5)).toBe(`${MIN_ROW_HEIGHT},,60`);
    expect(setRowHeight(",,60", 2, null)).toBe("");
  });

  it("produit une règle par ligne réglée, avec un identifiant sûr", () => {
    const css = rowHeightCss([{ id: 'a"b', rowHeights: "40,,90" }, { id: "c" }], ".s ");
    expect(css.split("\n")).toEqual([
      '.s .bn-block-outer[data-id="ab"] > .bn-block > .bn-block-content[data-content-type="table"] tr:nth-child(1) > :is(td, th) { height: 40px; }',
      '.s .bn-block-outer[data-id="ab"] > .bn-block > .bn-block-content[data-content-type="table"] tr:nth-child(3) > :is(td, th) { height: 90px; }',
    ]);
  });
});

describe("choix de la taille d'un tableau", () => {
  it("crée un tableau vide de la taille voulue", () => {
    expect(emptyRows(2, 3)).toEqual([{ cells: ["", "", ""] }, { cells: ["", "", ""] }]);
  });

  it("agrandit la grille quand on atteint son bord", () => {
    expect(gridSize({ rows: 2, cols: 3 })).toEqual({ rows: 8, cols: 10 });
    expect(gridSize({ rows: 8, cols: 10 })).toEqual({ rows: 9, cols: 11 });
    expect(gridSize({ rows: 20, cols: 20 })).toEqual({ rows: 20, cols: 20 });
  });
});
