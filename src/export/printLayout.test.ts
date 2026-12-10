import { describe, expect, it } from "vitest";
import { cutPoints, needsPrintLayout, planLayout, type FlowItem } from "./printLayout";

// Zone de texte de 1000 px de haut ; 10 px entre deux blocs.
const H = 1000;
const GAP = 10;

/** Empile les blocs dans le flux naturel (haut de chacun = bas du précédent + GAP ; le premier en haut de la page). */
const stack = (...specs: Partial<FlowItem>[]): FlowItem[] => {
  let top = 0;
  return specs.map((spec, k) => {
    const item: FlowItem = { kind: "block", top, height: 0, marginTop: k ? GAP : 0, marginBottom: GAP, ...spec };
    item.top = top;
    top += item.height + GAP;
    return item;
  });
};
/** Page de chaque bloc placé, par indice. */
const pages = (items: FlowItem[]) => {
  const plan = planLayout(items, H);
  return Object.fromEntries(plan.placed.map((p) => [p.index, p.page]));
};

/** Paragraphe de `n` lignes de 20 px (deux lignes au moins de chaque côté d'une coupure). */
const para = (n: number): Partial<FlowItem> => {
  const lines = Array.from({ length: n }, (_, k) => k * 20);
  return { kind: "text", height: n * 20, cuts: cutPoints(lines, 2), firstPart: lines[2] };
};
/** Tableau : en-tête de 40 px et `n` lignes de données de 40 px. */
const table = (n: number, keep = false): Partial<FlowItem> => {
  const tops = Array.from({ length: n }, (_, k) => 40 + k * 40);
  return { kind: "table", height: 40 + n * 40, cuts: keep ? undefined : cutPoints(tops, 2), firstPart: tops[2] };
};
const heading = (extra: Partial<FlowItem> = {}): Partial<FlowItem> => ({
  kind: "heading",
  height: 40,
  keepWithNext: true,
  ...extra,
});

describe("coupures permises", () => {
  it("garde au moins deux lignes de chaque côté", () => {
    expect(cutPoints([0, 1, 2, 3, 4, 5], 2)).toEqual([2, 3, 4]);
    expect(cutPoints([0, 1, 2, 3], 2)).toEqual([2]);
    expect(cutPoints([0, 1, 2], 2)).toEqual([]);
    expect(cutPoints([0, 1, 2], 1)).toEqual([1, 2]);
  });
});

describe("découpage en pages (planLayout)", () => {
  it("ne laisse pas un titre seul en bas de page : il passe avec deux lignes de la suite", () => {
    // Titre à 920 px : avec les deux premières lignes du paragraphe, il dépasserait.
    const low = stack({ height: 910 }, heading(), para(10));
    expect(pages(low)).toEqual({ 0: 0, 1: 1, 2: 1 });
    // Assez de place pour le titre et deux lignes : il reste, le paragraphe est coupé après.
    const high = stack({ height: 850 }, heading(), para(10));
    expect(pages(high)).toEqual({ 0: 0, 1: 0, 2: 0 });
  });

  it("garde un titre avec l'en-tête et les premières lignes du tableau qui le suit", () => {
    const items = stack({ height: 840 }, heading(), table(8));
    // 850 + 40 + 10 + (en-tête + deux lignes = 120) > 1000 : titre et tableau passent ensemble.
    expect(pages(items)).toEqual({ 0: 0, 1: 1, 2: 1 });
  });

  it("garde un intertitre (paragraphe court en gras) avec la liste qui le suit", () => {
    // 940 + 20 + 10 + deux lignes (40) > 1000.
    const items = stack({ height: 930 }, { kind: "block", height: 20, keepWithNext: true }, para(5));
    expect(pages(items)).toEqual({ 0: 0, 1: 1, 2: 1 });
  });

  it("ne coupe pas un tableau de 8 lignes qui commence à 90 % de la page : il passe entier", () => {
    const items = stack({ height: 890 }, table(8));
    const plan = planLayout(items, H);
    // 100 px restent : l'en-tête et une ligne tiendraient, mais pas deux lignes.
    expect(plan.placed[1]).toEqual({ index: 1, page: 1, y: 0 });
  });

  it("coupe un grand tableau avec au moins deux lignes de données de chaque côté", () => {
    const tops = Array.from({ length: 8 }, (_, k) => 40 + k * 40);
    // La coupure après la première ligne, ou avant la dernière, n'est jamais permise.
    expect(cutPoints(tops, 2)).toEqual([120, 160, 200, 240, 280]);
    // À 60 % : six lignes tiennent, les deux dernières passent à la page suivante.
    const items = stack({ height: 590 }, table(8), { height: 50 });
    const plan = planLayout(items, H);
    expect(plan.placed[1]).toEqual({ index: 1, page: 0, y: 600 });
    expect(plan.placed[2].page).toBe(1);
    // À 70 % : seules la coupure après deux lignes tient.
    const later = stack({ height: 750 }, table(8), { height: 50 });
    expect(pages(later)).toEqual({ 0: 0, 1: 0, 2: 1 });
  });

  it("passe un petit tableau (non coupable) entier à la page suivante", () => {
    const items = stack({ height: 750 }, table(6, true));
    expect(pages(items)).toEqual({ 0: 0, 1: 1 });
  });

  it("réduit une image « ajuster » pour tenir dans la place qui reste", () => {
    // Image de 600 × 560 px, légende de 40 px, largeur minimale 420 px (70 %).
    const figure = { kind: "figure" as const, height: 600, fit: { min: 420, width: 600, image: 560 } };
    const items = stack({ height: 500 }, figure);
    const plan = planLayout(items, H);
    // Reste 490 px : image (490 − 40 − 4) / 560 × 600 = 477 px de large, sur la même page.
    expect(plan.widths).toEqual({ 1: 477 });
    expect(plan.placed[1].page).toBe(0);
  });

  it("passe à la page suivante une image « ajuster » qui devrait descendre sous sa largeur minimale", () => {
    const figure = { kind: "figure" as const, height: 600, fit: { min: 540, width: 600, image: 560 } };
    const plan = planLayout(stack({ height: 500 }, figure), H);
    expect(plan.widths).toEqual({});
    expect(plan.placed[1].page).toBe(1);
  });

  it("réduit une image « ajuster » plus haute que la page, même en haut de page", () => {
    const figure = { kind: "figure" as const, height: 1200, fit: { min: 300, width: 600, image: 1160 } };
    const plan = planLayout(stack(figure), H);
    expect(plan.widths).toEqual({ 0: 494 });
    expect(plan.placed[0].page).toBe(0);
  });

  it("titre de niveau 1 « auto » : nouvelle page seulement si la page est remplie à plus de 60 %", () => {
    const full = planLayout(stack({ height: 700 }, heading({ autoBreak: true }), para(3)), H);
    expect(full.breakBefore).toEqual([1]);
    expect(full.placed[1]).toEqual({ index: 1, page: 1, y: GAP });
    const half = planLayout(stack({ height: 500 }, heading({ autoBreak: true }), para(3)), H);
    expect(half.breakBefore).toEqual([]);
    expect(half.placed[1].page).toBe(0);
    // En haut de page (après un saut forcé), rien à faire.
    const top = planLayout(stack(heading({ autoBreak: true }), para(3)), H);
    expect(top.breakBefore).toEqual([]);
  });

  it("image « flottante » : les paragraphes suivants remplissent le bas de la page, l'image vient juste après", () => {
    const items = stack(
      { height: 500 },
      { kind: "figure", height: 600, defer: true },
      { kind: "text", height: 100 },
      { kind: "text", height: 100 },
      heading(),
      para(3),
    );
    const plan = planLayout(items, H);
    expect(plan.moves).toEqual([{ index: 1, after: 3 }]);
    expect(plan.placed.map((p) => [p.index, p.page])).toEqual([
      [0, 0],
      [2, 0],
      [3, 0],
      [1, 1],
      [4, 1],
      [5, 1],
    ]);
  });
});

describe("mise en page mesurée", () => {
  it("ne s'exécute que si une option la demande", () => {
    expect(needsPrintLayout('<figure class="img"><img src="a"></figure>', false)).toBe(false);
    expect(needsPrintLayout('<figure class="img" data-fit="70"><img src="a"></figure>', false)).toBe(true);
    expect(needsPrintLayout('<figure class="img" data-defer=""><img src="a"></figure>', false)).toBe(true);
    expect(needsPrintLayout("<p>data-fit</p>", true)).toBe(true);
  });
});
