import { describe, expect, it } from "vitest";
import { newerBuild } from "./web";

describe("version web", () => {
  it("signale une autre construction que celle qui tourne", () => {
    expect(newerBuild({ version: "0.4.1", build: "0.4.1-b" }, "0.4.0-a")).toEqual({ version: "0.4.1", build: "0.4.1-b" });
    // Même version reconstruite : le code a changé, il faut recharger aussi.
    expect(newerBuild({ version: "0.4.0", build: "0.4.0-b" }, "0.4.0-a")).toEqual({ version: "0.4.0", build: "0.4.0-b" });
  });

  it("ne signale rien pour la même construction ou une réponse illisible", () => {
    expect(newerBuild({ version: "0.4.0", build: "0.4.0-a" }, "0.4.0-a")).toBeNull();
    expect(newerBuild(null, "a")).toBeNull();
    expect(newerBuild("<!doctype html>", "a")).toBeNull();
    expect(newerBuild({ version: "0.4.0" }, "a")).toBeNull();
    expect(newerBuild({ version: 4, build: "b" }, "a")).toBeNull();
  });
});
