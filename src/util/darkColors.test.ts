import { describe, expect, it } from "vitest";
import { darkCss, darkFill, darkInk } from "./darkColors";
import { docStyleCss, resolveDocStyle } from "../editor/docStyle";

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const contrastOnDark = (hex: string) => (lum(hex) + 0.05) / (lum("#191919") + 0.05);

describe("couleurs en thème sombre", () => {
  it("éclaircit un texte noir ou foncé, garde un texte déjà lisible", () => {
    expect(contrastOnDark(darkInk("#000000"))).toBeGreaterThan(4.5);
    expect(lum(darkInk("#000000"))).toBeLessThan(lum("#ffffff"));
    for (const c of ["#7c2d12", "#1e3a8a", "#37352f", "#0b5394"])
      expect(contrastOnDark(darkInk(c))).toBeGreaterThanOrEqual(4.5);
    expect(darkInk("#FDE68A")).toBe("#fde68a");
  });

  it("garde la teinte d'une couleur foncée", () => {
    const [r, , b] = [1, 3, 5].map((i) => parseInt(darkInk("#1e3a8a").slice(i, i + 2), 16));
    expect(b).toBeGreaterThan(r);
  });

  it("assombrit un fond clair", () => {
    expect(lum(darkFill("#fef3c7"))).toBeLessThan(0.1);
    expect(darkFill("#222222")).toBe("#222222");
  });

  it("produit la variante sombre d'un style de document, sous .dark", () => {
    const css = docStyleCss(resolveDocStyle({ theme: "rapport-sobre" }), "editor", ".nt-ds.nt-ds");
    const dark = darkCss(css, ".nt-ds.nt-ds");
    expect(dark).toContain(".dark .nt-ds.nt-ds");
    expect(dark).not.toMatch(/#000000/);
    expect(dark).not.toMatch(/font-family/);
    expect(dark.match(/\.nt-ds\.nt-ds/g)?.length).toBe(dark.match(/\.dark \.nt-ds\.nt-ds/g)?.length);
    expect(dark).toContain(":is(td, th) { border-bottom: 0.5pt solid #");
  });

  it("adapte les teintes rgba des fonds de code et de tableau", () => {
    const dark = darkCss(".s .code { background: rgba(0, 0, 0, 0.07); color: #000000 }", ".s");
    expect(dark).toMatch(/^\.dark \.s \.code \{ background: rgba\((\d+), \1, \1, 0\.07\); color: #[0-9a-f]{6}; \}$/);
    expect(dark).not.toContain("rgba(0, 0, 0");
  });

  it("ne garde rien sans couleur", () => {
    expect(darkCss(".s p { margin: 0 }", ".s")).toBe("");
    expect(darkCss("", ".s")).toBe("");
  });
});
