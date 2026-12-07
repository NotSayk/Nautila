import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { EDITS_MARK, editsToApply, markApplied, readPendingEdits } from "./pendingEdits";

describe("modifications demandées par un connecteur IA", () => {
  it("lit le contenu en attente et ignore ce qui est mal formé", () => {
    expect(readPendingEdits("# Markdown simple")).toBeNull();
    expect(readPendingEdits(null)).toBeNull();
    const stored =
      EDITS_MARK +
      JSON.stringify({
        base: "<!--html--><p>x</p>",
        edits: [
          { id: "a", mode: "append", markdown: "suite" },
          { id: "b", layout: "a4-landscape" },
          { id: "c", layout: null },
          { id: "d", mode: "supprimer", markdown: "?", layout: "a3" },
          { mode: "replace", markdown: "sans identifiant" },
        ],
      });
    expect(readPendingEdits(stored)).toEqual({
      base: "<!--html--><p>x</p>",
      edits: [
        { id: "a", mode: "append", markdown: "suite" },
        { id: "b", layout: "a4-landscape" },
        { id: "c", layout: null },
        { id: "d" },
      ],
    });
    expect(readPendingEdits(EDITS_MARK + "{illisible")).toEqual({ base: null, edits: [] });
  });

  it("n'applique pas deux fois une modification notée dans le document", () => {
    const doc = new Y.Doc();
    const edits = [{ id: "a" }, { id: "b" }];
    markApplied(doc, "a");
    // Notée dans un autre exemplaire du document (autre appareil) : la fusion suffit.
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    expect(editsToApply(other, edits)).toEqual([{ id: "b" }]);
  });
});
