import { useEffect, useState } from "react";
import type * as Y from "yjs";

/**
 * Réglages d'une page affichée en feuilles A4, gardés dans le document de la page (synchronisés
 * avec elle, dans l'historique des versions) : titre et icône facultatifs, marges propres,
 * page de garde, premier numéro.
 */
export type SheetSettings = {
  /** Titre (et icône) en haut de la première feuille ; sinon, ils restent au-dessus des feuilles. */
  showTitle: boolean;
  /** Marges propres à la page, en millimètres (sinon celles de l'impression). */
  margins: { top: number; right: number; bottom: number; left: number } | null;
  /** Page de garde : ni en-tête ni pied de page sur la première feuille. */
  cover: boolean;
  /** Numéro de la première feuille. */
  firstNumber: number;
};

export const DEFAULT_SHEET: SheetSettings = { showTitle: false, margins: null, cover: false, firstNumber: 1 };

const mm = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.min(80, Math.max(0, v)) : null);

export function cleanSheetSettings(raw: Record<string, unknown>): SheetSettings {
  const m = raw.margins as Record<string, unknown> | null | undefined;
  const margins =
    m && typeof m === "object"
      ? { top: mm(m.top), right: mm(m.right), bottom: mm(m.bottom), left: mm(m.left) }
      : null;
  const first = Number(raw.firstNumber);
  return {
    showTitle: raw.showTitle === true,
    margins:
      margins && margins.top !== null && margins.right !== null && margins.bottom !== null && margins.left !== null
        ? (margins as SheetSettings["margins"])
        : null,
    cover: raw.cover === true,
    firstNumber: Number.isInteger(first) ? Math.min(9999, Math.max(0, first)) : 1,
  };
}

export const sheetMap = (doc: Y.Doc) => doc.getMap<unknown>("sheet");

export function readSheetSettings(doc: Y.Doc | null): SheetSettings {
  return doc ? cleanSheetSettings(sheetMap(doc).toJSON()) : DEFAULT_SHEET;
}

export function writeSheetSettings(doc: Y.Doc, patch: Partial<SheetSettings>) {
  const map = sheetMap(doc);
  doc.transact(() => {
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      if (v === null || v === DEFAULT_SHEET[k as keyof SheetSettings]) map.delete(k);
      else map.set(k, v);
    }
  });
}

/** Réglages courants, suivis en direct (autre appareil, annulation). */
export function useSheetSettings(doc: Y.Doc | null): SheetSettings {
  const [settings, setSettings] = useState(() => readSheetSettings(doc));
  useEffect(() => {
    setSettings(readSheetSettings(doc));
    if (!doc) return;
    const map = sheetMap(doc);
    const update = () => setSettings(readSheetSettings(doc));
    map.observeDeep(update);
    return () => map.unobserveDeep(update);
  }, [doc]);
  return settings;
}
