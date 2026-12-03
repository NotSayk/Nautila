import { describe, expect, it } from "vitest";
import { joinSheets, moveSheetOrder, withoutIds } from "./sheetActions";

const p = (id: string) => ({ type: "paragraph", id });
const br = (id = "br") => ({ type: "pageBreak", id });
const mk = () => ({ type: "pageBreak", id: "new" });

describe("actions sur les feuilles", () => {
  it("réordonne les feuilles en les séparant par un saut de page", () => {
    const sheets = [[p("a"), br("b1")], [p("b")], [p("c"), p("c2")]];
    expect(moveSheetOrder(sheets, 2, 0, mk).map((b) => b.id)).toEqual(["c", "c2", "new", "a", "new", "b"]);
    expect(moveSheetOrder(sheets, 0, 2, mk).map((b) => b.id)).toEqual(["b", "new", "c", "c2", "new", "a"]);
  });

  it("n'ajoute pas de saut après un changement de section, ni pour une feuille sans bloc", () => {
    const sheets = [[p("a"), { type: "sectionBreak", id: "s" }], [], [p("b")]];
    expect(joinSheets(sheets, mk).map((b) => b.id)).toEqual(["a", "s", "b"]);
  });

  it("copie un bloc sans ses identifiants", () => {
    const copy = withoutIds({ type: "paragraph", id: "x", children: [{ type: "paragraph", id: "y" }] });
    expect(copy).toEqual({ type: "paragraph", children: [{ type: "paragraph", children: [] }] });
  });
});
