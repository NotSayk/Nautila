import { describe, expect, it } from "vitest";
import { applyPatchToBlocks, blockUrl, cleanPatch, resolveBlockRefs } from "./pagePatch";

type B = { id?: string; type: string; props?: Record<string, unknown>; children?: B[] };

const doc = (): B[] => [
  { id: "h", type: "heading", props: { text: "Résultats" } },
  { id: "i1", type: "image", props: { url: "nautila-file:f1", previewWidth: 400, caption: "Figure 1" } },
  { id: "p", type: "paragraph", props: { text: "Entre deux figures." } },
  { id: "i2", type: "image", props: { url: "data:image/png;base64,AAAA", previewWidth: 300, caption: "Figure 2" } },
  { id: "q", type: "paragraph", props: { text: "Conclusion." } },
];

// Convertisseur Markdown très simple : une ligne par bloc, ![légende](url) pour une image.
const toBlocks = (md: string): B[] =>
  md
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const img = /^!\[([^\]]*)\]\(([^)]*)\)$/.exec(line);
      return img
        ? { type: "image", props: { url: img[2], caption: img[1] } }
        : { type: "paragraph", props: { text: line } };
    });

describe("pagePatch", () => {
  it("remplace seulement les blocs visés et garde les autres tels quels", () => {
    const before = doc();
    const out = applyPatchToBlocks(before, [{ remove: ["p"], after: "i1", markdown: "Nouveau paragraphe." }], toBlocks);
    expect(out.map((b) => b.id)).toEqual(["h", "i1", undefined, "i2", "q"]);
    expect(out[2].props?.text).toBe("Nouveau paragraphe.");
    // Les images non visées sont les mêmes objets (largeur, légende, identifiant).
    expect(out[1]).toBe(before[1]);
    expect(out[3]).toBe(before[3]);
  });

  it("résout nautila-block: vers l'image du bloc d'origine (légende modifiée)", () => {
    const out = applyPatchToBlocks(
      doc(),
      [{ remove: ["i2"], after: "p", markdown: "![Figure 2 modifiée](nautila-block:i2)" }],
      toBlocks,
    );
    expect(out[3].props).toMatchObject({ url: "data:image/png;base64,AAAA", caption: "Figure 2 modifiée" });
    expect(out).toHaveLength(5);
  });

  it("insère au début, après un bloc, ou à la fin si l'ancre a disparu ; supprime sans Markdown", () => {
    const start = applyPatchToBlocks(doc(), [{ remove: [], after: null, markdown: "Avant." }], toBlocks);
    expect(start[0].props?.text).toBe("Avant.");
    const lost = applyPatchToBlocks(doc(), [{ remove: [], after: "absent", markdown: "Fin." }], toBlocks);
    expect(lost.at(-1)?.props?.text).toBe("Fin.");
    const removed = applyPatchToBlocks(doc(), [{ remove: ["i2"], after: "p", markdown: "" }], toBlocks);
    expect(removed.map((b) => b.id)).toEqual(["h", "i1", "p", "q"]);
  });

  it("cherche les adresses dans les enfants et rejette les opérations mal formées", () => {
    const nested: B[] = [{ id: "a", type: "column", children: [{ id: "img", type: "image", props: { url: "u" } }] }];
    expect(blockUrl(nested, "img")).toBe("u");
    expect(
      resolveBlockRefs([{ type: "image", props: { url: "nautila-block:img" } }], (id) => blockUrl(nested, id)),
    ).toEqual([{ type: "image", props: { url: "u" } }]);
    expect(cleanPatch([{ remove: ["x"], after: null, markdown: "t" }])).toEqual([
      { remove: ["x"], after: null, markdown: "t" },
    ]);
    expect(cleanPatch([{ remove: "x", after: null, markdown: "t" }])).toBeNull();
    expect(cleanPatch({})).toBeNull();
  });
});
