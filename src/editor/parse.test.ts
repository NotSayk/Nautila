import { describe, expect, it } from "vitest";
import { splitPageBreaks } from "./parse";

describe("sauts de page d'un Markdown importé", () => {
  it("découpe aux repères, sous plusieurs écritures", () => {
    expect(splitPageBreaks("a\n<!-- saut de page -->\nb\n  <!-- PageBreak -->  \nc\n\\newpage\nd")).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
    expect(splitPageBreaks("sans saut")).toEqual(["sans saut"]);
  });

  it("ignore les repères dans un bloc de code", () => {
    expect(splitPageBreaks("```html\n<!-- saut de page -->\n```\n<!-- saut de page -->\nfin")).toEqual([
      "```html\n<!-- saut de page -->\n```",
      "fin",
    ]);
  });
});
