import { beforeEach, describe, expect, it } from "vitest";
import { migratedDb } from "../db/testdb";
import { createPage, duplicatePage, listPages, updatePageMeta } from "./pages";
import {
  bandCss,
  cleanConfig,
  createStyle,
  EXPORT_SELECTORS,
  headingNumber,
  isLight,
  styleBands,
  deleteStyle,
  listStyles,
  pageStyle,
  setDefaultStyle,
  styleCss,
  styleScope,
  stylesFromFile,
  stylesToFile,
  updateStyle,
} from "./styles";

beforeEach(async () => {
  await migratedDb();
});

describe("cleanConfig", () => {
  it("ne garde que des valeurs reconnues", () => {
    const raw = {
      h1: { color: "#ff0000", font: "serif", size: 300, bold: true },
      h2: { color: "red; background: url(x)", font: "Arial; } body { display:none", size: "20" },
      body: { background: "#00ff00", italic: "yes" },
      evil: { color: "#000000" },
    };
    expect(cleanConfig(raw)).toEqual({
      h1: { color: "#ff0000", font: "serif", size: 96, bold: true },
      body: { background: "#00ff00" },
    });
  });

  it("supporte une configuration absente ou invalide", () => {
    expect(cleanConfig(null)).toEqual({});
    expect(cleanConfig("x")).toEqual({});
  });
});

describe("styleCss", () => {
  it("produit des règles limitées à la portée donnée", () => {
    const css = styleCss({ h1: { color: "#2563eb", size: 30, underline: true }, body: { font: "mono" } }, ".scope");
    expect(css).toContain('.scope .bn-editor .bn-block-content[data-content-type="heading"][data-level="1"]');
    expect(css).toContain('.scope .bn-editor .bn-block-content[data-content-type="heading"]:not([data-level])');
    expect(css).toContain("color: #2563eb");
    expect(css).toContain("--level: 30px");
    expect(css).toContain("text-decoration: underline");
    expect(css).toMatch(/\.scope \.bn-editor \{ font-family: .*monospace/);
    expect(css.split("\n").every((rule) => rule.startsWith(".scope "))).toBe(true);
  });

  it("ignore les valeurs injectées", () => {
    const css = styleCss({ h1: { color: "red} body{display:none" } } as never, ".scope");
    expect(css).toBe("");
  });

  it("numérote les titres avec des compteurs, imbriqués si demandé", () => {
    const css = styleCss({ numbering: { h1: "upper-roman", h2: "decimal", nested: true } }, ".scope");
    expect(css).toContain(".scope .bn-editor { counter-reset: nt-h1 nt-h2 nt-h3 nt-fig equation nt-fn; }");
    expect(css).toContain("counter-increment: nt-h1; counter-set: nt-h2 0 nt-h3 0");
    expect(css).toContain('content: counter(nt-h1, upper-roman) ". "');
    expect(css).toContain('content: counter(nt-h1, upper-roman) "." counter(nt-h2, decimal) ". "');
    expect(css).not.toContain("counter(nt-h3");
    // Le sommaire a ses propres compteurs : les remettre à zéro ne touche pas ceux des titres.
    expect(css).toContain("counter-reset: nt-toc1 nt-toc2 nt-toc3");
    expect(css).toContain('counter(nt-toc1, upper-roman) "." counter(nt-toc2, decimal) ". "');
    expect(headingNumber({ h2: "lower-alpha" }, 2)).toBe('counter(nt-h2, lower-alpha) ". "');
    expect(headingNumber({ h2: "lower-alpha" }, 1)).toBeNull();
  });

  it("numérote les légendes et pose le fond de page", () => {
    const css = styleCss(
      { figures: { label: 'Fig"} body{x' }, paper: { pattern: "seyes", color: "#fffbeb" } },
      ".scope",
      EXPORT_SELECTORS,
    );
    expect(css).toContain(
      '.scope .page figure.image figcaption::before { content: "Fig\\"\\7d  body\\7b x" " " counter(nt-fig) " : "',
    );
    expect(css).toMatch(/\.scope \.page \{ background-color: #fffbeb; background-image: linear-gradient/);
    // Table des figures : mêmes numéros, compteur propre remis à zéro dans la liste.
    expect(css).toContain(".scope .page .toc { counter-reset: nt-lof; }");
    expect(css).toContain(".scope .page .toc a[data-figure] { counter-increment: nt-lof; }");
    expect(css).toContain(
      '.scope .page .toc a[data-figure]::before { content: "Fig\\"\\7d  body\\7b x" " " counter(nt-lof) " : "; }',
    );
    const both = styleCss({ figures: { label: "Figure" }, numbering: { h1: "decimal" } }, ".s", EXPORT_SELECTORS);
    expect(both).toContain(".s .page .toc { counter-reset: nt-toc1 nt-toc2 nt-toc3 nt-lof; }");
    expect(both).not.toContain("counter-reset: nt-lof;");
    expect(css).toContain("print-color-adjust: exact");
  });

  it("rend les poignées des blocs lisibles sur le fond de page", () => {
    expect(isLight("#ffffff")).toBe(true);
    expect(isLight("#fffbeb")).toBe(true);
    expect(isLight("#1f1f1f")).toBe(false);
    const light = styleCss({ paper: { color: "#ffffff" } }, ".s");
    expect(light).toContain(".s .bn-container[data-color-scheme] { --bn-colors-side-menu: rgb(55 53 47 / 0.6);");
    expect(light).toContain(".s .bn-container[data-color-scheme] .bn-side-menu { --bn-colors-hovered-background");
    expect(styleCss({ paper: { color: "#202020" } }, ".s")).toContain("--bn-colors-side-menu: rgb(255 255 255 / 0.6)");
    // Rien de tel dans le document exporté, ni sans couleur de fond.
    expect(styleCss({ paper: { color: "#ffffff" } }, "html", EXPORT_SELECTORS)).not.toContain("side-menu");
    expect(styleCss({ paper: { pattern: "grid" } }, ".s")).not.toContain("side-menu");
  });

  it("garde l'en-tête et le pied de page d'un style", () => {
    const config = cleanConfig({ footer: { center: "{page} / {pages}", right: 3 }, header: { left: "" } });
    expect(config).toEqual({ footer: { left: "", center: "{page} / {pages}", right: "" } });
    expect(styleBands(config)).toEqual({
      header: { left: "", center: "", right: "" },
      footer: { left: "", center: "{page} / {pages}", right: "" },
    });
    expect(styleBands({})).toBeNull();
    expect(cleanConfig({ numbering: { h1: "evil", h2: "decimal" }, paper: { pattern: "x" } })).toEqual({
      numbering: { h2: "decimal" },
    });
  });

  it("met en forme légendes, en-tête et pied de page, et le sommaire", () => {
    const config = cleanConfig({
      caption: { align: "center", bold: true },
      band: { font: "serif", size: 12, italic: true, align: "right" },
      toc: { underline: false, leaders: false, pages: true, align: "evil" },
    });
    expect(config).toEqual({
      caption: { align: "center", bold: true },
      band: { font: "serif", size: 12, italic: true },
      toc: { underline: false, leaders: false },
    });
    const css = styleCss(config, ".s");
    expect(css).toContain(
      '.s .bn-editor [data-content-type="image"] .bn-file-caption { font-weight: 700; text-align: center; }',
    );
    expect(css).toContain(".s .sheet-band { font-family: Lyon-Text");
    expect(css).toContain(".s .bn-editor .toc button .toc-text { text-decoration: none; }");
    expect(css).toContain(".s .bn-editor .toc button .toc-leader { visibility: hidden; }");
    // Pas de sélecteur vide pour l'en-tête du PDF : il passe par bandCss.
    expect(styleCss(config, "html", EXPORT_SELECTORS)).not.toMatch(/(^|\n) *\{/);
    expect(bandCss(config)).toBe(
      "font-family: " + 'Lyon-Text, Georgia, "Times New Roman", serif; font-size: 12px; font-style: italic;',
    );
    expect(bandCss({})).toBe("");
  });

  it("exporte et réimporte des styles à partager, en ne gardant que des valeurs reconnues", () => {
    const file = stylesToFile([{ name: "Bio", config: { h1: { color: "#123456" }, caption: { align: "center" } } }]);
    expect(stylesFromFile(file)).toEqual([
      { name: "Bio", config: { h1: { color: "#123456" }, caption: { align: "center" } } },
    ]);
    const hostile = JSON.stringify({
      format: "nautila-styles",
      styles: [{ name: "  \u0000", config: { h1: { color: "red;}" }, body: { font: "x" } } }, null, 3],
    });
    expect(stylesFromFile(hostile)).toEqual([{ name: "Style", config: {} }]);
    expect(() => stylesFromFile("{}")).toThrow();
    expect(() => stylesFromFile("pas du json")).toThrow();
  });

  it("donne une classe sûre", () => {
    expect(styleScope('a"b c{d}-1')).toBe("ts-abcd-1");
  });
});

describe("styles en base", () => {
  it("crée, modifie et liste les styles", async () => {
    const id = await createStyle("Coloré", { h1: { color: "#ff0000" } });
    await updateStyle(id, { name: "Rouge", config: { h1: { color: "#aa0000" }, h2: { italic: true } } });
    const [style] = await listStyles();
    expect(style).toMatchObject({ id, name: "Rouge", is_default: 0 });
    expect(style.config).toEqual({ h1: { color: "#aa0000" }, h2: { italic: true } });
  });

  it("n'a qu'un style par défaut", async () => {
    const a = await createStyle("A", {});
    const b = await createStyle("B", {});
    await setDefaultStyle(a);
    await setDefaultStyle(b);
    expect((await listStyles()).map((s) => [s.name, s.is_default])).toEqual([
      ["A", 0],
      ["B", 1],
    ]);
    await setDefaultStyle(null);
    expect((await listStyles()).every((s) => !s.is_default)).toBe(true);
  });

  it("applique le style de la page, sinon celui par défaut, sauf « aucun »", async () => {
    const a = await createStyle("A", {});
    const b = await createStyle("B", {});
    await setDefaultStyle(a);
    const styles = await listStyles();
    expect(pageStyle(null, styles)?.id).toBe(a);
    expect(pageStyle(b, styles)?.id).toBe(b);
    expect(pageStyle("disparu", styles)?.id).toBe(a);
    expect(pageStyle("none", styles)).toBeNull();
  });

  it("remet les pages au style par défaut quand leur style est supprimé", async () => {
    const id = await createStyle("A", {});
    const page = await createPage({ title: "Note" });
    await updatePageMeta(page.id, { style_id: id });
    await deleteStyle(id);
    expect(await listStyles()).toEqual([]);
    expect((await listPages()).find((p) => p.id === page.id)?.style_id).toBeNull();
  });
});

describe("icône et style d'une page", () => {
  it("sont enregistrés et recopiés à la duplication", async () => {
    const page = await createPage({ title: "Cours" });
    await updatePageMeta(page.id, { icon_glyph: "flask", icon_color: "#16a34a", style_id: "s1" });
    const copyId = await duplicatePage(page.id, " (copie)");
    const copy = (await listPages()).find((p) => p.id === copyId);
    expect(copy).toMatchObject({ icon_glyph: "flask", icon_color: "#16a34a", style_id: "s1" });
  });
});
