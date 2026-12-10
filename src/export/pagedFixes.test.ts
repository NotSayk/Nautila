import { describe, expect, it } from "vitest";
import { wordStartAt } from "./pagedFixes";

describe("wordStartAt", () => {
  it("ramène la coupure au début du mot", () => {
    expect(wordStartAt("on mélangerait tout", 6)).toBe(3);
    expect(wordStartAt("on mélangerait tout", 3)).toBe(3);
    expect(wordStartAt("database.tests.*", 4)).toBe(0);
    expect(wordStartAt("un  deux", 8)).toBe(4);
    expect(wordStartAt("mot", 0)).toBe(0);
  });
});
