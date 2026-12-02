import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../db";
import { migratedDb } from "../db/testdb";
import { getSetting, setSetting } from "../data/settings";
import { DEFAULT_PRINT, loadPrintSettings, PRINT_SETTING, savePrintSettings } from "./printSettings";

/** Stockage local factice (le navigateur n'existe pas dans les tests). */
function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
  return data;
}

beforeEach(async () => {
  await migratedDb();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("réglages synchronisés", () => {
  it("enregistre une valeur JSON et la note pour la synchronisation", async () => {
    await setSetting("x", { a: 1 });
    expect(await getSetting("x")).toEqual({ a: 1 });
    expect(await db().all("SELECT tbl, id FROM sync_log WHERE tbl = 'settings'")).toEqual([
      { tbl: "settings", id: "x" },
    ]);
  });

  it("n'écrit rien si la valeur ne change pas", async () => {
    await setSetting("x", { a: 1 });
    const [{ updated_at }] = await db().all<{ updated_at: number }>("SELECT updated_at FROM settings");
    await new Promise((r) => setTimeout(r, 5));
    await setSetting("x", { a: 1 });
    expect(await db().all("SELECT updated_at FROM settings")).toEqual([{ updated_at }]);
  });

  it("renvoie undefined pour un réglage absent", async () => {
    expect(await getSetting("absent")).toBeUndefined();
  });
});

describe("réglages d'impression", () => {
  it("sont lus et enregistrés dans la table synchronisée", async () => {
    fakeStorage();
    expect(await loadPrintSettings()).toEqual(DEFAULT_PRINT);
    await savePrintSettings({ ...DEFAULT_PRINT, format: "A5", header: { left: "{titre}", center: "", right: "" } });
    expect(await getSetting(PRINT_SETTING)).toMatchObject({ format: "A5", header: { left: "{titre}" } });
    expect((await loadPrintSettings()).format).toBe("A5");
  });

  it("reprennent une fois les réglages gardés dans le navigateur par la version précédente", async () => {
    const storage = fakeStorage({ "nautila.print": JSON.stringify({ ...DEFAULT_PRINT, orientation: "landscape" }) });
    expect((await loadPrintSettings()).orientation).toBe("landscape");
    expect(await getSetting(PRINT_SETTING)).toMatchObject({ orientation: "landscape" });
    expect(storage.has("nautila.print")).toBe(false);
  });

  it("préfèrent les réglages synchronisés à ceux du navigateur", async () => {
    await setSetting(PRINT_SETTING, { ...DEFAULT_PRINT, format: "A3" });
    const storage = fakeStorage({ "nautila.print": JSON.stringify({ ...DEFAULT_PRINT, format: "letter" }) });
    expect((await loadPrintSettings()).format).toBe("A3");
    expect(storage.has("nautila.print")).toBe(false);
  });
});
