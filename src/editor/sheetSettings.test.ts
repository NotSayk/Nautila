import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { cleanSheetSettings, DEFAULT_SHEET, readSheetSettings, writeSheetSettings } from "./sheetSettings";

describe("réglages de feuille", () => {
  it("titre masqué par défaut, valeurs invalides écartées", () => {
    expect(cleanSheetSettings({})).toEqual(DEFAULT_SHEET);
    expect(cleanSheetSettings({ showTitle: "oui", firstNumber: -3, margins: { top: 10 } })).toEqual({
      ...DEFAULT_SHEET,
      firstNumber: 0,
    });
    expect(cleanSheetSettings({ margins: { top: 10, right: 200, bottom: 5, left: 0 } }).margins).toEqual({
      top: 10,
      right: 80,
      bottom: 5,
      left: 0,
    });
  });

  it("s'enregistre dans le document de la page, sans garder les valeurs par défaut", () => {
    const doc = new Y.Doc();
    writeSheetSettings(doc, { showTitle: true, cover: true, firstNumber: 3 });
    expect(readSheetSettings(doc)).toEqual({ ...DEFAULT_SHEET, showTitle: true, cover: true, firstNumber: 3 });
    writeSheetSettings(doc, { showTitle: false, firstNumber: 1 });
    expect(doc.getMap("sheet").toJSON()).toEqual({ cover: true });
  });
});
