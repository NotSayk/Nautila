import { describe, expect, it } from "vitest";
import {
  arrange,
  wordStart,
  blockCss,
  COLUMN_GAP,
  FOOTNOTE_SEPARATOR,
  paginate,
  SHEET_GAP,
  type FlowBlock,
  type PageSpec,
} from "./sheetLayout";

// Feuille de 1000 px, marges de 100 px : 800 px de texte par feuille.
const A: PageSpec = { width: 600, height: 1000, margins: { top: 100, right: 50, bottom: 100, left: 50 }, columns: 1 };
const LANDSCAPE: PageSpec = { ...A, width: 1000, height: 600 };
const TWO_COLS: PageSpec = { ...A, columns: 2 };
const block = (id: string, top: number, height: number, extra: Partial<FlowBlock> = {}): FlowBlock => ({
  id,
  top,
  height,
  section: 0,
  ...extra,
});
const where = (r: ReturnType<typeof paginate>, id: string) => {
  const p = r.placements.find((x) => x.id === id)!;
  return [p.page, p.column, Math.round(p.y)];
};

describe("pagination des feuilles", () => {
  it("laisse en place ce qui tient sur la première feuille", () => {
    const r = paginate([block("a", 0, 300), block("b", 310, 300)], [A]);
    expect(r.pages).toHaveLength(1);
    expect(where(r, "b")).toEqual([0, 0, 310]);
    expect(r.spacers).toEqual([]);
  });

  it("passe en haut de la feuille suivante le bloc qui dépasserait, sans l'espace qui le précédait", () => {
    const r = paginate([block("a", 0, 500), block("b", 510, 400), block("c", 920, 50)], [A]);
    expect(r.pages).toHaveLength(2);
    expect(where(r, "b")).toEqual([1, 0, 0]);
    // c suit b avec le même écart qu'avant.
    expect(where(r, "c")).toEqual([1, 0, 410]);
    expect(r.pages[1].blocks).toEqual(["b", "c"]);
    // b pourrait être coupé si l'on connaissait ses lignes.
    expect(r.wanted).toEqual(["b"]);
  });

  it("respecte les sauts de page et la nouvelle page avant un Titre 1", () => {
    const r = paginate(
      [
        block("a", 0, 100),
        block("br", 100, 2, { kind: "pageBreak" }),
        block("b", 102, 100),
        block("h", 202, 40, { breakBefore: true }),
        block("c", 242, 40),
      ],
      [A],
    );
    expect(r.pages).toHaveLength(3);
    expect(where(r, "br")).toEqual([0, 0, 100]);
    expect(where(r, "b")).toEqual([1, 0, 0]);
    expect(where(r, "h")).toEqual([2, 0, 0]);
    // Un saut en tout début de feuille ne laisse pas de feuille vide.
    expect(paginate([block("br", 0, 2, { kind: "pageBreak" }), block("a", 2, 50)], [A]).pages).toHaveLength(1);
  });

  it("Titre 1 « auto » : nouvelle feuille seulement si la feuille est remplie à plus de 60 %", () => {
    const at = (fill: number) =>
      where(paginate([block("a", 0, fill), block("h", fill, 40, { autoBreak: 0.6, keepWithNext: true }), block("p", fill + 40, 40)], [A]), "h");
    // 800 px de texte par feuille : 500 px, c'est moins de 60 % ; 600 px, plus.
    expect(at(450)).toEqual([0, 0, 450]);
    expect(at(500)).toEqual([1, 0, 0]);
    // En haut d'une feuille, rien ne change.
    expect(where(paginate([block("h", 0, 40, { autoBreak: 0.6 })], [A]), "h")).toEqual([0, 0, 0]);
  });

  it("ne laisse pas un titre seul en bas de feuille", () => {
    const r = paginate(
      [block("a", 0, 740), block("h", 740, 40, { keepWithNext: true }), block("p", 780, 100)],
      [A],
    );
    expect(where(r, "h")).toEqual([1, 0, 0]);
    expect(where(r, "p")).toEqual([1, 0, 40]);
  });

  it("coupe un long paragraphe entre deux lignes, avec deux lignes au moins de chaque côté", () => {
    // Paragraphe de 10 lignes de 30 px, posé à 650 : 5 lignes tiennent (650 + 150 = 800).
    const lines = Array.from({ length: 9 }, (_, k) => (k + 1) * 30);
    const r = paginate([block("a", 0, 640), block("p", 650, 300, { lines }), block("q", 950, 30)], [A]);
    expect(r.pages).toHaveLength(2);
    expect(r.spacers).toEqual([{ id: "p", offset: 150, height: 1000 + SHEET_GAP - (650 + 150) }]);
    expect(r.pages[1].continued).toBe(true);
    // La suite du paragraphe occupe 150 px en haut de la feuille 2, q vient après.
    const q = r.placements.find((x) => x.id === "q")!;
    expect([q.page, Math.round(q.y)]).toEqual([1, 150]);
    expect(q.spacerAbove).toBe(r.spacers[0].height);

    // Une seule ligne tiendrait : le paragraphe passe entier sur la feuille suivante.
    const r2 = paginate([block("a", 0, 760), block("p", 770, 300, { lines })], [A]);
    expect(r2.spacers).toEqual([]);
    expect(where(r2, "p")).toEqual([1, 0, 0]);
  });

  it("garde trois lignes de chaque côté d'un long bloc de code coupé", () => {
    // Code de 10 lignes de 30 px posé à 680 : 4 lignes tiendraient (680 + 120 = 800).
    const lines = Array.from({ length: 9 }, (_, k) => (k + 1) * 30);
    const code = (top: number) => block("c", top, 300, { lines, keepLines: 3 });
    const r = paginate([block("a", 0, 670), code(680)], [A]);
    expect(r.spacers).toEqual([{ id: "c", offset: 120, height: 1000 + SHEET_GAP - (680 + 120) }]);
    // 2 lignes seulement tiendraient : le bloc passe entier sur la feuille suivante.
    const r2 = paginate([block("a", 0, 730), code(740)], [A]);
    expect(r2.spacers).toEqual([]);
    expect(where(r2, "c")).toEqual([1, 0, 0]);
    // Il en tiendrait 8 sur 10 : la coupure laisse 3 lignes à la suite (7 + 3).
    const r3 = paginate([block("a", 0, 550), code(560)], [A]);
    expect(r3.spacers[0].offset).toBe(210);
  });

  it("coupe plusieurs fois un bloc plus long qu'une feuille", () => {
    const lines = Array.from({ length: 59 }, (_, k) => (k + 1) * 30);
    const r = paginate([block("p", 0, 1800, { lines })], [A]);
    expect(r.pages).toHaveLength(3);
    expect(r.spacers.map((s) => s.offset)).toEqual([780, 1560]);
  });

  it("coupe un tableau en décalant ses rangées, sans pousser la suite du flux", () => {
    const lines = Array.from({ length: 9 }, (_, k) => (k + 1) * 30);
    const r = paginate([block("a", 0, 640), block("t", 650, 300, { lines, splitByTransform: true }), block("q", 950, 30)], [A]);
    expect(r.spacers).toEqual([{ id: "t", offset: 150, height: 1000 + SHEET_GAP - 800, transform: true }]);
    const q = r.placements.find((x) => x.id === "q")!;
    expect([q.page, Math.round(q.y), q.spacerAbove]).toEqual([1, 150, 0]);
  });

  it("garde ensemble une image flottante et le texte qui l'entoure", () => {
    const r = paginate([block("a", 0, 600), block("img", 610, 400), block("p", 610, 80), block("q", 690, 80)], [A]);
    expect(where(r, "img")).toEqual([1, 0, 0]);
    expect(where(r, "p")).toEqual([1, 0, 0]);
    expect(where(r, "q")).toEqual([1, 0, 80]);
  });

  it("remplit les colonnes de texte avant de changer de feuille", () => {
    const r = paginate([block("a", 0, 500), block("b", 500, 500), block("c", 1000, 500)], [TWO_COLS]);
    expect(where(r, "b")).toEqual([0, 1, 0]);
    expect(where(r, "c")).toEqual([1, 0, 0]);
  });

  it("commence chaque section sur une nouvelle feuille, à sa taille", () => {
    const r = paginate(
      [
        block("a", 0, 100),
        block("s", 100, 30, { kind: "sectionBreak" }),
        block("b", 130, 100, { section: 1 }),
      ],
      [A, LANDSCAPE],
    );
    expect(r.pages.map((p) => p.spec)).toEqual([0, 1]);
    expect(where(r, "b")).toEqual([1, 0, 0]);
    const { origins, width, height } = arrange(r.pages, [A, LANDSCAPE], 1);
    expect(origins).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 1000 + SHEET_GAP },
    ]);
    expect([width, height]).toEqual([1000, 1600 + SHEET_GAP]);
    const side = arrange(r.pages, [A, LANDSCAPE], 2);
    expect(side.origins[1]).toEqual({ x: 600 + SHEET_GAP, y: 0 });
    expect([side.width, side.height]).toEqual([1600 + SHEET_GAP, 1000]);
  });

  it("pose la suite sous un saut de section placé en tout début de texte", () => {
    const r = paginate(
      [block("s", 0, 30, { kind: "sectionBreak" }), block("a", 30, 100, { section: 1 }), block("b", 130, 100, { section: 1 })],
      [A, LANDSCAPE],
    );
    expect(r.pages.map((p) => p.spec)).toEqual([1]);
    expect(where(r, "a")).toEqual([0, 0, 30]);
    expect(where(r, "b")).toEqual([0, 0, 130]);
  });

  it("passe en deux colonnes sur la même feuille quand le format ne change pas", () => {
    const r = paginate(
      [
        block("a", 0, 200),
        block("s", 200, 30, { kind: "sectionBreak" }),
        block("b", 230, 500, { section: 1 }),
        block("c", 730, 400, { section: 1 }),
        block("s2", 1130, 30, { section: 1, kind: "sectionBreak" }),
        block("d", 1160, 30, { section: 2 }),
      ],
      [A, TWO_COLS, A],
    );
    expect(where(r, "b")).toEqual([0, 0, 230]);
    // c ne tient plus sous b : il part en haut de la deuxième colonne, au niveau où les colonnes commencent.
    expect(where(r, "c")).toEqual([0, 1, 230]);
    // Retour à une colonne : sous la plus longue des deux.
    expect(where(r, "d")).toEqual([0, 0, 760]);
    expect(r.pages).toHaveLength(1);
  });

  it("réserve la place des notes de bas de page sur la feuille de leur appel", () => {
    const note = { key: "1", offset: 10, height: 60 };
    // 760 + 40 = 800 tiendrait sans la note : avec elle (60 + filet), le bloc passe à la feuille suivante.
    const r = paginate([block("a", 0, 760), block("b", 760, 40, { footnotes: [note] })], [A]);
    expect(where(r, "b")).toEqual([1, 0, 0]);
    expect(r.pages[1].footnotes).toEqual(["1"]);
    expect(r.pages[1].footnoteHeight).toBe(60);
    const fits = paginate([block("a", 0, 600), block("b", 600, 40, { footnotes: [note] })], [A]);
    expect(fits.pages).toHaveLength(1);
    expect(600 + 40 + 60 + FOOTNOTE_SEPARATOR).toBeLessThanOrEqual(800);
  });

  it("écrit les déplacements et largeurs des blocs (identifiants filtrés)", () => {
    expect(blockCss(".s", [{ id: "a1", dx: 0, dy: 10.4, width: 300 }])).toBe(
      '.s .bn-block-outer[data-id="a1"] { transform: translate(0px, 10px); width: 300px; }',
    );
    expect(blockCss(".s", [{ id: '"]{}', dy: 5 }, { id: "b", dx: 0, dy: 0 }])).toBe("");
    expect(COLUMN_GAP).toBeGreaterThan(0);
  });
});

describe("coupure d'un paragraphe entre deux feuilles", () => {
  const text = "On y trouvait à la fois la lecture des formulaires";
  it("ne coupe jamais au milieu d'un mot", () => {
    const at = text.indexOf("ture");
    expect(wordStart(text, at)).toBe(text.indexOf("lecture"));
    expect(wordStart(text, text.indexOf("lecture"))).toBe(text.indexOf("lecture"));
    expect(wordStart(text, 0)).toBe(0);
  });
  it("coupe après un trait d'union, et dans un mot plus long qu'une ligne", () => {
    expect(wordStart("lecture-écriture", 10)).toBe(8);
    const url = "https://exemple.fr/" + "a".repeat(80);
    expect(wordStart(url, 70)).toBe(70);
  });
});
