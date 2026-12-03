import { describe, expect, it } from "vitest";
import { movesCss, paginate, sheetOrigin, stageSize, SHEET_GAP, type SheetGeometry } from "./sheetLayout";

// Feuille de 1000 px, marges de 100 px : 800 px de texte par feuille.
const g: SheetGeometry = { width: 600, height: 1000, margins: { top: 100, right: 50, bottom: 100, left: 50 }, columns: 1 };
const block = (id: string, top: number, height: number) => ({ id, top, height });

describe("pagination des feuilles", () => {
  it("laisse en place ce qui tient sur la première feuille", () => {
    expect(paginate([block("a", 0, 300), block("b", 310, 300)], g)).toEqual({ pages: 1, moves: [] });
  });

  it("passe en haut de la feuille suivante le bloc qui dépasserait, puis décale la suite", () => {
    const { pages, moves } = paginate([block("a", 0, 500), block("b", 510, 400), block("c", 920, 50)], g);
    expect(pages).toBe(2);
    // b : en haut de la zone de texte de la feuille 2 (1000 + écart), sans l'espace de 10 px qui le précédait.
    expect(moves[0]).toEqual({ id: "b", dx: 0, dy: 1000 + SHEET_GAP - 510 });
    // c suit b avec le même écart qu'avant.
    expect(moves[1]).toEqual({ id: "c", dx: 0, dy: 1000 + SHEET_GAP + 410 - 920 });
  });

  it("met les feuilles côte à côte sur deux colonnes", () => {
    const two = { ...g, columns: 2 as const };
    const { pages, moves } = paginate([block("a", 0, 700), block("b", 700, 700), block("c", 1400, 700)], two);
    expect(pages).toBe(3);
    expect(moves).toEqual([
      { id: "b", dx: 600 + SHEET_GAP, dy: -700 },
      { id: "c", dx: 0, dy: 1000 + SHEET_GAP - 1400 },
    ]);
    expect(sheetOrigin(3, two)).toEqual({ x: 600 + SHEET_GAP, y: 1000 + SHEET_GAP });
    expect(stageSize(3, two)).toEqual({ width: 1200 + SHEET_GAP, height: 2000 + SHEET_GAP });
    expect(stageSize(1, two)).toEqual({ width: 600, height: 1000 });
  });

  it("fait changer de feuille ensemble une image flottante et ce qui l'entoure", () => {
    const { pages, moves } = paginate([block("a", 0, 600), block("img", 610, 400), block("p", 610, 80), block("q", 690, 80)], g);
    expect(pages).toBe(2);
    const dy = 1000 + SHEET_GAP - 610;
    expect(moves).toEqual([
      { id: "img", dx: 0, dy },
      { id: "p", dx: 0, dy },
      { id: "q", dx: 0, dy },
    ]);
  });

  it("garde à côté de l'image flottante le paragraphe qui l'entoure", () => {
    // Image flottante de 300 px, puis deux paragraphes qui commencent à sa hauteur.
    const blocks = [block("img", 0, 300), block("p1", 0, 120), block("p2", 120, 120)];
    expect(paginate(blocks, g)).toEqual({ pages: 1, moves: [] });
    // Sur la deuxième feuille, le décalage est le même pour l'image et ce qui l'entoure.
    const later = paginate([block("a", 0, 700), block("img", 710, 300), block("p", 710, 100)], g);
    expect(later.moves).toEqual([
      { id: "img", dx: 0, dy: 1000 + SHEET_GAP - 710 },
      { id: "p", dx: 0, dy: 1000 + SHEET_GAP - 710 },
    ]);
  });

  it("laisse déborder un bloc plus haut qu'une feuille, la suite reprend après lui", () => {
    // 1700 px depuis le haut de la feuille 1 : 800 de texte, 228 entre les deux zones, reste 672 sur la feuille 2.
    const { pages, moves } = paginate([block("big", 0, 1700), block("after", 1700, 100)], g);
    expect(pages).toBe(2);
    // En une seule colonne, la suite est déjà à sa place : rien à déplacer.
    expect(moves).toEqual([]);
    // Le bloc suivant qui ne tient plus passe à la feuille 3.
    const next = paginate([block("big", 0, 1700), block("after", 1700, 200)], g);
    expect(next.pages).toBe(3);
    expect(next.moves).toEqual([{ id: "after", dx: 0, dy: 2 * (1000 + SHEET_GAP) - 1700 }]);
  });

  it("produit une feuille de style sûre", () => {
    expect(movesCss(".s", [{ id: 'x"] body {', dx: 1, dy: 2 }])).toBe(
      '.s .bn-block-outer[data-id="xbody"] { transform: translate(1px, 2px); }',
    );
  });
});
