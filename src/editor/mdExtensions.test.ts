import { describe, expect, it } from "vitest";
import { blocksWithExtensions, splitExtensions, toMm, type LooseBlock } from "./mdExtensions";

/** Analyseur Markdown très simple : un paragraphe par ligne, une image par `![alt](url)` (alt dans `name`, comme BlockNote). */
const parse = (md: string): LooseBlock[] =>
  md
    .split(/\n+/)
    .filter((l) => l.trim())
    .map((line) => {
      const img = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(line.trim());
      if (img) return { type: "image", props: { url: img[2], name: img[1], caption: "" } };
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

  it("laisse intacts les commentaires qui ne sont pas des extensions", () => {
    const md = "<!-- coverage: 80% -->\n\nTexte <!-- note perso -->";
    const pieces = splitExtensions(md);
    expect(pieces.every((p) => p.kind === "md")).toBe(true);
    expect(pieces.map((p) => (p.kind === "md" ? p.text : "")).join("")).toContain("coverage");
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
});
