import { describe, expect, it } from "vitest";
import {
  blocksWithExtensions,
  imageWidthPercent,
  resolveComments,
  settingLabel,
  splitExtensions,
  toMm,
  type LooseBlock,
} from "./mdExtensions";

/** Analyseur Markdown très simple : un paragraphe par ligne, une image par `![alt](url)` (alt dans `name`, comme BlockNote). */
const parse = (md: string): LooseBlock[] =>
  md
    .split(/\n+/)
    .filter((l) => l.trim())
    .map((line) => {
      const img = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(line.trim());
      if (img) return { type: "image", props: { url: img[2], name: img[1], caption: "" } };
      const heading = /^(#{1,6}) (.*)$/.exec(line.trim());
      if (heading)
        return { type: "heading", props: { level: heading[1].length }, content: [{ type: "text", text: heading[2], styles: {} }] };
      if (line.trim().startsWith("|")) {
        const cells = line.trim().slice(1, -1).split("|");
        return { type: "table", props: {}, content: { type: "tableContent", columnWidths: cells.map(() => undefined), rows: [{ cells }] } };
      }
      return { type: "paragraph", props: {}, content: [{ type: "text", text: line.trim(), styles: {} }] };
    });

describe("extensions Markdown de mise en page", () => {
  it("convertit les longueurs en millimètres", () => {
    expect(toMm("2cm")).toBe(20);
    expect(toMm("15 mm")).toBe(15);
    expect(toMm("72pt")).toBe(25.4);
    expect(toMm("30")).toBe(30);
    expect(toMm("2,5 cm")).toBe(25);
    expect(toMm("beaucoup")).toBeNull();
  });

  it("reconnaît la page de garde (français ou anglais)", () => {
    const pieces = splitExtensions(
      "<!-- page de garde\ntitre: Rapport de stage\nsous-titre: Analyse\nauteur: Alice\nauteur: Bob\nÉtablissement: Université de Lyon\ndate: Juin 2026\n-->\n\nTexte",
    );
    expect(pieces[0]).toEqual({
      kind: "block",
      block: {
        type: "coverPage",
        props: {
          title: "Rapport de stage",
          subtitle: "Analyse",
          authors: "Alice\nBob",
          institution: "Université de Lyon",
          date: "Juin 2026",
        },
      },
    });
    const en = splitExtensions("<!-- cover page\ntitle: Report\nauthors: Ann\n-->");
    expect(en[0]).toMatchObject({
      kind: "block",
      block: { type: "coverPage", props: { title: "Report", authors: "Ann" } },
    });
  });

  it("garde tels quels les commentaires qui ne sont pas des extensions", () => {
    // Seul sur sa ligne : un bloc « comment » qui garde le texte exact ; dans une ligne : du Markdown.
    expect(splitExtensions("<!-- coverage: 80% -->\n\nTexte <!-- note perso -->")).toEqual([
      { kind: "block", block: { type: "comment", props: { text: " coverage: 80% " } } },
      { kind: "md", text: "\nTexte <!-- note perso -->" },
    ]);
    // Sur plusieurs lignes.
    expect(splitExtensions("<!-- à revoir :\n  le chiffre 3\n-->\nSuite")).toEqual([
      { kind: "block", block: { type: "comment", props: { text: " à revoir :\n  le chiffre 3\n", glue: true } } },
      { kind: "md", text: "Suite" },
    ]);
    // Dans une liste ou un bloc de code : laissé au Markdown.
    expect(splitExtensions("- point\n  <!-- note -->").every((p) => p.kind === "md")).toBe(true);
    expect(splitExtensions("```\n<!-- code -->\n```").every((p) => p.kind === "md")).toBe(true);
  });

  it("ne colle jamais un tableau au commentaire ou au paragraphe qui le précède", () => {
    // Un commentaire inconnu juste avant un tableau : le tableau reste un tableau.
    const md = "<!-- truc: largeur 100% -->\n| A | B |\n| --- | --- |\n| x | y |";
    const pieces = splitExtensions(md);
    expect(pieces[0]).toEqual({ kind: "block", block: { type: "comment", props: { text: " truc: largeur 100% ", glue: true } } });
    expect(pieces[1]).toEqual({ kind: "md", text: "| A | B |\n| --- | --- |\n| x | y |" });
    // Un paragraphe collé à l'en-tête d'un tableau : une ligne vide entre les deux.
    expect(splitExtensions("Texte\n| A | B |\n|---|---|\n| x | y |")).toEqual([
      { kind: "md", text: "Texte\n\n| A | B |\n|---|---|\n| x | y |" },
    ]);
    // Un tableau directif reste un tableau, avec ses réglages.
    const [table] = blocksWithExtensions("<!-- tableau: largeur 100% -->\n| A | B |\n| --- | --- |", parse, 600);
    expect(table).toMatchObject({ type: "table", props: { tableWidth: 100 } });
  });

  it("applique à l'export les commentaires gardés qu'il reconnaît", () => {
    const blocks = resolveComments(
      [
        { id: "c1", type: "comment", props: { text: " sommaire: niveaux 1-2 " } },
        { id: "c2", type: "comment", props: { text: " image: largeur 50%, flottante " } },
        { id: "i", type: "image", props: { url: "a.png" } },
        { id: "c3", type: "comment", props: { text: " note perso " } },
        { id: "p", type: "paragraph", props: {} },
      ],
      600,
    );
    expect(blocks.map((b) => [b.id, b.type])).toEqual([
      ["c1", "toc"],
      ["i", "image"],
      ["c3", "comment"],
      ["p", "paragraph"],
    ]);
    expect(blocks[0].props).toEqual({ minLevel: 1, maxLevel: 2 });
    expect(blocks[1].props).toMatchObject({ previewWidth: 300, relWidth: 50, defer: true });
  });

  it("produit sommaire, saut de page, espace et section", () => {
    const md =
      "<!-- sommaire -->\n\n[toc]\n\n<!-- saut de page -->\n\n\\newpage\n\n<!-- espace: 2cm -->\n\n<!-- nouvelle section : paysage, 2 colonnes -->";
    const blocks = blocksWithExtensions(md, parse).map((b) => [b.type, b.props ?? null]);
    expect(blocks).toEqual([
      ["toc", null],
      ["toc", null],
      ["pageBreak", null],
      ["pageBreak", null],
      ["spacer", { height: 20 }],
      ["sectionBreak", { orientation: "landscape", columns: 2 }],
    ]);
  });

  it("aligne le bloc suivant, ou tous ceux d'un intervalle", () => {
    const md = "<!-- align: centre -->\nA\n\nB\n\n<!-- align: droite -->\nC\n\nD\n<!-- /align -->\n\nE";
    const blocks = blocksWithExtensions(md, parse);
    const align = blocks.map((b) => [(b.content as { text: string }[])[0].text, b.props?.textAlignment ?? "left"]);
    expect(align).toEqual([
      ["A", "center"],
      ["B", "left"],
      ["C", "right"],
      ["D", "right"],
      ["E", "left"],
    ]);
  });

  it("règle largeur, alignement et légende de l'image suivante", () => {
    const md =
      "<!-- image: largeur 50%, centre -->\n![Schéma du montage](https://exemple.fr/a.png)\n\n![](https://exemple.fr/photo.png)";
    const [first, second] = blocksWithExtensions(md, parse, 600);
    expect(first.props).toMatchObject({ previewWidth: 300, textAlignment: "center", caption: "Schéma du montage" });
    expect(second.props?.previewWidth).toBeUndefined();
  });

  it("lit les options du sommaire : niveaux, profondeur, titre (français ou anglais)", () => {
    const toc = (md: string) => blocksWithExtensions(md, parse).map((b) => [b.type, b.props ?? null]);
    expect(toc("<!-- sommaire: niveaux 1-2 -->")).toEqual([["toc", { minLevel: 1, maxLevel: 2 }]]);
    expect(toc("<!-- sommaire: profondeur 3 -->")).toEqual([["toc", { maxLevel: 3 }]]);
    expect(toc("<!-- toc: depth 2 -->")).toEqual([["toc", { maxLevel: 2 }]]);
    expect(toc("<!-- table of contents: levels 2-3 -->")).toEqual([["toc", { minLevel: 2, maxLevel: 3 }]]);
    expect(toc('<!-- sommaire: titre "Table des matières", niveaux 1-2 -->')).toEqual([
      ["toc", { minLevel: 1, maxLevel: 2, title: "Table des matières" }],
    ]);
    expect(toc("<!-- sommaire: titre « Plan » -->")).toEqual([["toc", { title: "Plan" }]]);
    // Option inconnue : le commentaire reste un commentaire.
    expect(toc("<!-- sommaire: couleur rouge -->").map(([type]) => type)).not.toContain("toc");
  });

  it("exclut du sommaire le titre qui suit « hors sommaire »", () => {
    const blocks = blocksWithExtensions("<!-- hors sommaire -->\n# Remerciements\n\n# Introduction\n\n<!-- no toc -->\n## Annexe", parse);
    expect(blocks.map((b) => [b.content && (b.content as { text: string }[])[0].text, b.props?.tocExclude ?? false])).toEqual([
      ["Remerciements", true],
      ["Introduction", false],
      ["Annexe", true],
    ]);
  });

  it("règle la largeur et les colonnes du tableau suivant", () => {
    const md = "<!-- tableau: largeur 100%, colonnes 50% 15% 35% -->\n|a|b|c|\n\n<!-- table: width 60% -->\n|d|e|\n\n|f|g|";
    const [first, second, third] = blocksWithExtensions(md, parse, 600);
    expect(first.props).toMatchObject({ tableWidth: 100 });
    expect((first.content as { columnWidths: number[] }).columnWidths).toEqual([300, 90, 210]);
    // Parts écrites gardées telles quelles, avec les largeurs qu'elles ont données (read_page).
    expect(first.props).toMatchObject({ tableColumns: "50% 15% 35%", tableColumnsPx: "300 90 210" });
    expect(second.props).toMatchObject({ tableWidth: 60 });
    expect(third.props?.tableWidth).toBeUndefined();
    // « largeur pleine », et des colonnes seules : pleine largeur.
    const [full] = blocksWithExtensions("<!-- tableau: largeur pleine -->\n|a|b|", parse, 600);
    expect(full.props?.tableWidth).toBe(100);
    const [cols] = blocksWithExtensions("<!-- tableau: colonnes 1 3 -->\n|a|b|", parse, 600);
    expect(cols.props?.tableWidth).toBe(100);
    expect((cols.content as { columnWidths: number[] }).columnWidths).toEqual([150, 450]);
  });

  it("lit « ajuster » (largeur minimale) et « flottante » sur une image", () => {
    const md =
      "<!-- image: largeur 100%, centre, ajuster 70% -->\n![](https://exemple.fr/a.png)\n\n<!-- image: fit -->\n![](https://exemple.fr/b.png)\n\n<!-- image: flottante -->\n![](https://exemple.fr/c.png)";
    const [a, b, c] = blocksWithExtensions(md, parse, 600);
    expect(a.props).toMatchObject({ previewWidth: 600, textAlignment: "center", fit: 70 });
    expect(b.props).toMatchObject({ fit: 50 });
    expect(c.props).toMatchObject({ defer: true });
    expect(c.props?.fit).toBeUndefined();
  });

  it("garde une largeur d'image en % tant que l'image n'est pas redimensionnée", () => {
    const md = "<!-- image: largeur 100% -->\n![](https://exemple.fr/a.png)\n\n<!-- image: largeur 8cm -->\n![](https://exemple.fr/b.png)";
    const [a, b] = blocksWithExtensions(md, parse, 600);
    expect(a.props).toMatchObject({ previewWidth: 600, relWidth: 100, relWidthPx: 600 });
    expect(imageWidthPercent(a.props)).toBe(100);
    expect(b.props).toMatchObject({ relWidth: 0, relWidthPx: 0 });
    expect(imageWidthPercent(b.props)).toBeNull();
    // Redimensionnée à la main dans l'éditeur : la largeur en pixels l'emporte.
    expect(imageWidthPercent({ ...a.props, previewWidth: 420 })).toBeNull();
  });

  it("décrit les réglages d'un bloc pour l'éditeur", () => {
    const words = {
      levels: "Niveaux {a}–{b}",
      tableWidth: "Largeur {n} %",
      columns: "colonnes {list} %",
      imageWidth: "{n} %",
      fit: "ajuster {n} %",
      defer: "flottante",
      noToc: "hors sommaire",
    };
    expect(settingLabel("toc", { minLevel: 1, maxLevel: 2 }, words)).toBe("Niveaux 1–2");
    expect(settingLabel("toc", {}, words)).toBe("");
    expect(settingLabel("heading", { tocExclude: true }, words)).toBe("hors sommaire");
    expect(settingLabel("table", { tableWidth: 100 }, words, [300, 90, 210])).toBe("Largeur 100 % · colonnes 50 / 15 / 35 %");
    expect(settingLabel("table", { tableWidth: 0 }, words, [300, 90])).toBe("");
    expect(settingLabel("image", { previewWidth: 600, relWidth: 100, relWidthPx: 600, fit: 70, defer: true }, words)).toBe(
      "100 % · ajuster 70 % · flottante",
    );
  });
});
