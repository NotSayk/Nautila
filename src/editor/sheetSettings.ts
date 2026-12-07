import { useEffect, useState } from "react";
import * as Y from "yjs";
import { pageLayout, type PageLayout } from "../data/pages";
import { fromBase64 } from "../util/base64";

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
  /**
   * Format de la page tel que le document le porte (pour qu'il suive le partage) : null pour une
   * page libre, undefined si le document ne le dit pas (page jamais réglée depuis).
   */
  layout?: PageLayout | null;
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
    ...(raw.layout === FREE ? { layout: null } : pageLayout(raw.layout) ? { layout: pageLayout(raw.layout) } : {}),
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

/** Valeur gardée dans le document pour une page libre (l'absence de valeur veut dire « inconnu »). */
const FREE = "free";

/** Écrit le format de la page dans son document : il voyage ainsi avec le partage. */
export function writeDocLayout(doc: Y.Doc, layout: PageLayout | null) {
  const value = layout ?? FREE;
  if (sheetMap(doc).get("layout") !== value) sheetMap(doc).set("layout", value);
}

/** Format porté par un document enregistré (base64), ou undefined s'il n'en porte pas. */
export function storedDocLayout(ydoc: string | null | undefined): PageLayout | null | undefined {
  if (!ydoc) return undefined;
  try {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, fromBase64(ydoc));
    return readSheetSettings(doc).layout;
  } catch {
    return undefined;
  }
}

/**
 * Format à afficher : pour une page partagée, celui que porte le document (choisi par n'importe
 * quel participant) ; sinon celui de la page sur cet appareil.
 */
export function effectiveLayout(local: unknown, shared: boolean, settings: SheetSettings): PageLayout | null {
  return shared && settings.layout !== undefined ? settings.layout : pageLayout(local);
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
