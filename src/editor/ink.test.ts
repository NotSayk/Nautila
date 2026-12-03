import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { arrowHead, cleanStroke, hitStroke, inkArray, inkByBlock, inkSvg, nearestBlock, simplify, strokePath } from "./ink";

const stroke = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  block: "b1",
  tool: "pen",
  color: "#e03e3e",
  width: 2.5,
  points: [0, 0, 10, 0, 20, 10],
  ...over,
});

describe("dessins", () => {
  it("écarte un trait invalide et corrige couleur et épaisseur", () => {
    expect(cleanStroke(null)).toBeNull();
    expect(cleanStroke(stroke({ tool: "laser" }))).toBeNull();
    expect(cleanStroke(stroke({ points: [1, 2, 3] }))).toBeNull();
    expect(cleanStroke(stroke({ points: [1, "x"] }))).toBeNull();
    expect(cleanStroke(stroke({ block: "" }))).toBeNull();
    const fixed = cleanStroke(stroke({ color: "red;}<script>", width: 500 }))!;
    expect(fixed.color).toBe("#e03e3e");
    expect(fixed.width).toBe(40);
  });

  it("allège un tracé sans perdre ses extrémités", () => {
    expect(simplify([0, 0, 0.5, 0.5, 1, 1, 10, 10, 10.2, 10.2])).toEqual([0, 0, 10, 10, 10.2, 10.2]);
  });

  it("produit un chemin lissé, un point pour un clic", () => {
    expect(strokePath([5, 5])).toBe("M5 5l0.01 0");
    expect(strokePath([0, 0, 10, 0])).toBe("M0 0L10 0");
    expect(strokePath([0, 0, 10, 0, 20, 10])).toBe("M0 0Q10 0 15 5L20 10");
    // Pointe dirigée vers la droite : les deux ailes sont à gauche de la pointe.
    const head = arrowHead([0, 0, 100, 0], 2.5);
    expect(head).toMatch(/^M[\d.]+ -?[\d.]+L100 0L[\d.]+ -?[\d.]+$/);
    expect(Number(head.slice(1).split(" ")[0])).toBeLessThan(100);
  });

  it("trouve le trait sous la gomme", () => {
    const s = cleanStroke(stroke())!;
    expect(hitStroke(s, 5, 3, 2)).toBe(true);
    expect(hitStroke(s, 5, 20, 2)).toBe(false);
  });

  it("accroche au bloc qui contient le point, sinon au plus proche", () => {
    const blocks: [string, { x: number; y: number; width: number; height: number }][] = [
      ["a", { x: 0, y: 0, width: 500, height: 40 }],
      ["b", { x: 0, y: 50, width: 500, height: 40 }],
      ["c", { x: 600, y: 0, width: 500, height: 40 }],
    ];
    expect(nearestBlock(blocks, 100, 60)?.[0]).toBe("b");
    expect(nearestBlock(blocks, 100, 300)?.[0]).toBe("b");
    expect(nearestBlock(blocks, 900, 20)?.[0]).toBe("c");
    expect(nearestBlock([], 0, 0)).toBeNull();
  });

  it("garde les traits dans le document de la page, et les exporte par bloc", () => {
    const doc = new Y.Doc();
    inkArray(doc).push([stroke(), stroke({ id: "s2", block: "b2", tool: "arrow" }), { bad: true }] as never[]);
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    const byBlock = inkByBlock(inkArray(copy).toArray());
    expect([...byBlock.keys()]).toEqual(["b1", "b2"]);
    const svg = inkSvg(byBlock.get("b2")!);
    expect(svg).toContain('<div class="ink">');
    // Flèche : le trait et sa pointe.
    expect(svg.match(/<path /g)).toHaveLength(2);
    expect(inkSvg([])).toBe("");
  });
});
