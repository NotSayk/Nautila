import { describe, expect, it } from "vitest";
import { leadingCovers, pagePrintSettings, sheetMargins } from "./document";
import { DEFAULT_PRINT } from "./printSettings";
import { DEFAULT_SHEET } from "../editor/sheetSettings";

const look = (docStyle = {}, sheet = DEFAULT_SHEET) => ({ textStyle: null, docStyle, sheet, layout: "a4" as const });

describe("mise en forme d'une page exportée", () => {
  it("compte les pages de garde du début seulement", () => {
    const empty = { type: "paragraph", content: [] };
    expect(
      leadingCovers([{ type: "coverPage" }, empty, { type: "coverPage" }, { type: "heading", content: [{}] }]),
    ).toBe(2);
    expect(leadingCovers([{ type: "heading", content: [{}] }, { type: "coverPage" }])).toBe(0);
    expect(leadingCovers([])).toBe(0);
  });

  it("prend l'en-tête, le pied et les marges du style du document", () => {
    const s = pagePrintSettings(structuredClone(DEFAULT_PRINT), look({ theme: "rapport-sobre" }));
    expect(s.footer.center).toBe("{page}");
    expect(s.margins).toEqual({ top: 25, right: 25, bottom: 25, left: 25 });
    expect(s.format).toBe("A4");
    // Marges propres de la feuille d'abord.
    const own = { ...DEFAULT_SHEET, margins: { top: 10, right: 10, bottom: 10, left: 10 } };
    expect(pagePrintSettings(structuredClone(DEFAULT_PRINT), look({ theme: "rapport-sobre" }, own)).margins.top).toBe(
      10,
    );
    expect(sheetMargins(look({}, DEFAULT_SHEET), DEFAULT_PRINT)).toEqual(DEFAULT_PRINT.margins);
  });

  it("garde les réglages d'impression d'une page sans style", () => {
    const s = pagePrintSettings(structuredClone(DEFAULT_PRINT), look());
    expect(s.footer).toEqual(DEFAULT_PRINT.footer);
    expect(s.margins).toEqual(DEFAULT_PRINT.margins);
  });
});
