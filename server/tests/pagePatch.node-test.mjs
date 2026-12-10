// Modifications ciblées d'une page (pagePatch.mjs) : découpage, comparaison bloc par bloc, remplacements.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyTextEdits, blockChanges, joinChunks, planPatch, splitUnits } from "../pagePatch.mjs";

const chunks = [
  { id: "h", text: "# Titre" },
  { id: "i1", text: "<!-- image: largeur 400px, centre -->\n![Figure 1](nautila-file:f1)" },
  { id: "p", text: "Paragraphe entre deux images." },
  { id: "i2", text: "![Figure 2](nautila-file:f2)" },
  { id: "c", text: "```js\nconst a = 1;\n\nconst b = 2;\n```" },
];
const full = chunks.map((c) => c.text).join("\n\n");

describe("pagePatch", () => {
  it("découpe sans couper le code, les commentaires sur plusieurs lignes ni une image et sa largeur", () => {
    assert.deepEqual(splitUnits("a\n\n```\nx\n\ny\n```\n\n<!-- page de garde\ntitre: T\n\n-->\n\nb"), [
      "a",
      "```\nx\n\ny\n```",
      "<!-- page de garde\ntitre: T\n\n-->",
      "b",
    ]);
    assert.deepEqual(splitUnits(chunks[1].text), [chunks[1].text]);
  });

  it("ne change rien quand le texte est le même", () => {
    assert.deepEqual(planPatch(chunks, full), []);
    // Espaces en fin de ligne et lignes vides en plus : sans effet.
    assert.deepEqual(planPatch(chunks, `${full.replace("# Titre", "# Titre   ")}\n\n\n`), []);
  });

  it("ne remplace que le paragraphe modifié entre deux images", () => {
    const ops = planPatch(chunks, full.replace("entre deux images", "entre les deux figures"));
    assert.deepEqual(ops, [{ remove: ["p"], after: "i1", markdown: "Paragraphe entre les deux figures." }]);
  });

  it("ne remplace que l'image dont la légende change", () => {
    const ops = planPatch(chunks, full.replace("Figure 1]", "Figure 1 : accueil]"));
    assert.deepEqual(ops, [
      {
        remove: ["i1"],
        after: "h",
        markdown: "<!-- image: largeur 400px, centre -->\n![Figure 1 : accueil](nautila-file:f1)",
      },
    ]);
  });

  it("ajoute, supprime et déplace en gardant les autres blocs", () => {
    assert.deepEqual(planPatch(chunks, `Avant\n\n${full}`), [{ remove: [], after: null, markdown: "Avant" }]);
    assert.deepEqual(planPatch(chunks, `${full}\n\nFin`), [{ remove: [], after: "c", markdown: "Fin" }]);
    assert.deepEqual(planPatch(chunks, full.replace("Paragraphe entre deux images.\n\n", "")), [
      { remove: ["p"], after: "i1", markdown: "" },
    ]);
    // Deux modifications éloignées : deux opérations, le reste intact.
    const twice = planPatch(chunks, full.replace("# Titre", "# Rapport").replace("Figure 2", "Figure B"));
    assert.deepEqual(twice, [
      { remove: ["h"], after: null, markdown: "# Rapport" },
      { remove: ["i2"], after: "p", markdown: "![Figure B](nautila-file:f2)" },
    ]);
    // Un paragraphe coupé en deux : un seul bloc remplacé par deux.
    assert.deepEqual(planPatch(chunks, full.replace("entre deux", "entre\n\ndeux")), [
      { remove: ["p"], after: "i1", markdown: "Paragraphe entre\n\ndeux images." },
    ]);
  });

  it("applique les remplacements tous ou aucun, et dit lequel échoue", () => {
    assert.equal(
      applyTextEdits("un deux trois", [
        { old_text: "deux", new_text: "2" },
        { old_text: "un 2", new_text: "1 2" },
      ]),
      "1 2 trois",
    );
    assert.throws(
      () =>
        applyTextEdits("a b", [
          { old_text: "a", new_text: "x" },
          { old_text: "z", new_text: "y" },
        ]),
      /edit 2 : old_text est introuvable/,
    );
    assert.throws(() => applyTextEdits("a a", [{ old_text: "a", new_text: "x" }]), /edit 1 : old_text apparaît 2 fois/);
    assert.throws(() => applyTextEdits("a", [{ old_text: "", new_text: "x" }]), /non vide/);
    assert.throws(() => applyTextEdits("a", []), /liste non vide/);
    assert.equal(applyTextEdits("a b", [{ old_text: " b", new_text: "" }]), "a");
  });

  it("compte les blocs remplacés un par un, sous-blocs compris", () => {
    // 22 titres « #### X » rangés sous 4 blocs de premier niveau, devenus « **X** » d'un seul coup.
    const nested = Array.from({ length: 4 }, (_, k) => ({
      id: `s${k}`,
      text: [`## Partie ${k}`, ...Array.from({ length: k < 2 ? 6 : 5 }, (_, i) => `  #### Point ${k}.${i}`)].join("\n\n"),
    }));
    const before = nested.map((c) => c.text).join("\n\n");
    const after = before.replace(/#### (Point [\d.]+)/g, "**$1**");
    assert.equal(before.match(/####/g).length, 22);
    assert.deepEqual(blockChanges(before, after), { kept: 4, replaced: 22, added: 0, removed: 0 });
    // Les opérations remplacent bien les 4 blocs de premier niveau qui les contiennent.
    assert.equal(planPatch(nested, after).reduce((n, op) => n + op.remove.length, 0), 4);
    assert.deepEqual(blockChanges(full, full), { kept: 5, replaced: 0, added: 0, removed: 0 });
    assert.deepEqual(blockChanges(full, `${full}\n\nFin\n\nFin bis`), { kept: 5, replaced: 0, added: 2, removed: 0 });
    assert.deepEqual(blockChanges(full, full.replace("Paragraphe entre deux images.\n\n", "")), {
      kept: 4,
      replaced: 0,
      added: 0,
      removed: 1,
    });
  });

  it("enregistre un changement de type même quand le texte affiché est le même", () => {
    const blocks = [
      { id: "a", text: "#### Méthode" },
      { id: "b", text: "**Résultats**" },
      { id: "c", text: "Texte." },
    ];
    const text = blocks.map((c) => c.text).join("\n\n");
    // Titre → paragraphe en gras, et paragraphe → titre.
    const swapped = "**Méthode**\n\n#### Résultats\n\nTexte.";
    assert.deepEqual(planPatch(blocks, swapped), [
      { remove: ["a"], after: null, markdown: "**Méthode**" },
      { remove: ["b"], after: "a", markdown: "#### Résultats" },
    ]);
    assert.deepEqual(blockChanges(text, swapped), { kept: 1, replaced: 2, added: 0, removed: 0 });
    // Niveau de titre changé : un changement aussi.
    assert.deepEqual(planPatch(blocks, text.replace("####", "##")), [
      { remove: ["a"], after: null, markdown: "## Méthode" },
    ]);
  });

  it("garde un commentaire collé au bloc suivant, sans ligne vide entre eux", () => {
    const blocks = [
      { id: "c", text: "<!-- réglage-futur: largeur 100% -->", glue: true },
      { id: "t", text: "| A | B |\n| --- | --- |\n| x | y |" },
      { id: "p", text: "Fin." },
    ];
    const text = joinChunks(blocks);
    assert.equal(text, "<!-- réglage-futur: largeur 100% -->\n| A | B |\n| --- | --- |\n| x | y |\n\nFin.");
    assert.deepEqual(planPatch(blocks, text), []);
    // Autre bloc modifié : commentaire et tableau gardés.
    assert.deepEqual(planPatch(blocks, text.replace("Fin.", "Fin revue.")), [
      { remove: ["p"], after: "t", markdown: "Fin revue." },
    ]);
    // Tableau modifié : remplacé avec son commentaire, toujours collé.
    assert.deepEqual(planPatch(blocks, text.replace("| x |", "| z |")), [
      {
        remove: ["c", "t"],
        after: null,
        markdown: "<!-- réglage-futur: largeur 100% -->\n| A | B |\n| --- | --- |\n| z | y |",
      },
    ]);
  });
});
