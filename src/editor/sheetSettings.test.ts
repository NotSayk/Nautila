import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { toBase64 } from "../util/base64";
import {
  cleanSheetSettings,
  DEFAULT_SHEET,
  effectiveLayout,
  readSheetSettings,
  storedDocLayout,
  writeDocLayout,
  writeSheetSettings,
} from "./sheetSettings";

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

  it("garde le format de la page dans le document, pour qu'il suive le partage", () => {
    const doc = new Y.Doc();
    expect(readSheetSettings(doc).layout).toBeUndefined();
    expect(storedDocLayout(toBase64(Y.encodeStateAsUpdate(doc)))).toBeUndefined();
    writeDocLayout(doc, "a4-landscape");
    expect(readSheetSettings(doc).layout).toBe("a4-landscape");
    expect(storedDocLayout(toBase64(Y.encodeStateAsUpdate(doc)))).toBe("a4-landscape");
    // Page libre : écrite explicitement, pour l'emporter sur l'ancien format des autres participants.
    writeDocLayout(doc, null);
    expect(readSheetSettings(doc).layout).toBeNull();
    expect(cleanSheetSettings({ layout: "a3" }).layout).toBeUndefined();
    expect(storedDocLayout("pas du base64 !")).toBeUndefined();
    expect(storedDocLayout(null)).toBeUndefined();
  });

  it("affiche le format du document pour une page partagée, sinon celui de l'appareil", () => {
    const a4 = { ...DEFAULT_SHEET, layout: "a4" as const };
    expect(effectiveLayout(null, true, a4)).toBe("a4");
    expect(effectiveLayout(null, false, a4)).toBeNull();
    expect(effectiveLayout("a4", true, { ...DEFAULT_SHEET, layout: null })).toBeNull();
    expect(effectiveLayout("a4-landscape", true, DEFAULT_SHEET)).toBe("a4-landscape");
  });
});
