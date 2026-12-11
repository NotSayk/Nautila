import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { covers, EDITS_MARK, editsToApply, markApplied, readPendingEdits } from "./pendingEdits";
import { toBase64 } from "../util/base64";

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

  it("n'applique une modification que sur un document qui contient la version de son calcul", () => {
    // Document du serveur : un premier appareil y a écrit, puis un second.
    const server = new Y.Doc();
    server.getText("t").insert(0, "un");
    const late = new Y.Doc();
    Y.applyUpdate(late, Y.encodeStateAsUpdate(server));
    const writer = new Y.Doc();
    Y.applyUpdate(writer, Y.encodeStateAsUpdate(server));
    writer.getText("t").insert(2, " deux");
    Y.applyUpdate(server, Y.encodeStateAsUpdate(writer));
    const sv = toBase64(Y.encodeStateVector(server));
    // L'appareil en retard attend la synchronisation ; à jour (ou en avance), il peut l'appliquer.
    expect(covers(late, sv)).toBe(false);
    Y.applyUpdate(late, Y.encodeStateAsUpdate(server));
    expect(covers(late, sv)).toBe(true);
    late.getText("t").insert(0, ">");
    expect(covers(late, sv)).toBe(true);
    // Sans version (serveur plus ancien) ou illisible : appliquée comme avant.
    expect(covers(late, undefined)).toBe(true);
    expect(covers(late, "%%%")).toBe(true);
    const stored = EDITS_MARK + JSON.stringify({ base: null, edits: [{ id: "a", patch: [], sv }] });
    expect(readPendingEdits(stored)?.edits[0].sv).toBe(sv);
  });
});
