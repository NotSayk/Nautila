import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDb } from "../db/testdb";
import { getSetting, setSetting } from "./settings";
import { DEFAULT_GOAL, GOAL_SETTING, loadDailyGoal, setDailyGoal } from "./stats";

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

describe("objectif du jour", () => {
  it("vaut 20 par défaut", async () => {
    fakeStorage();
    expect(await loadDailyGoal()).toBe(DEFAULT_GOAL);
  });

  it("est enregistré dans les réglages synchronisés, borné entre 1 et 999", async () => {
    fakeStorage();
    expect(await setDailyGoal(35.4)).toBe(35);
    expect(await getSetting(GOAL_SETTING)).toBe(35);
    expect(await loadDailyGoal()).toBe(35);
    expect(await setDailyGoal(5000)).toBe(999);
    expect(await setDailyGoal(0)).toBe(1);
  });

  it("reprend une fois l'objectif gardé dans le navigateur par la version précédente", async () => {
    const storage = fakeStorage({ "nautila.dailyGoal": "42" });
    expect(await loadDailyGoal()).toBe(42);
    expect(await getSetting(GOAL_SETTING)).toBe(42);
    expect(storage.has("nautila.dailyGoal")).toBe(false);
  });

  it("préfère l'objectif synchronisé à celui du navigateur", async () => {
    await setSetting(GOAL_SETTING, 15);
    const storage = fakeStorage({ "nautila.dailyGoal": "42" });
    expect(await loadDailyGoal()).toBe(15);
    expect(storage.has("nautila.dailyGoal")).toBe(false);
  });

  it("ignore une valeur synchronisée invalide", async () => {
    fakeStorage();
    await setSetting(GOAL_SETTING, "beaucoup");
    expect(await loadDailyGoal()).toBe(DEFAULT_GOAL);
  });
});
