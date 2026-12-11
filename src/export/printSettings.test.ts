import { describe, expect, it } from "vitest";
import { nativeCounters, needsPagination, pageRules } from "./print";
import {
  bandContent,
  bandParts,
  bandPreview,
  cleanPrintSettings,
  DEFAULT_PRINT,
  printCss,
  type PrintSettings,
} from "./printSettings";

const ctx = { title: "Révisions", path: "S1 › Bio", date: "2 décembre 2026" };
const settings = (patch: Partial<PrintSettings>): PrintSettings => ({ ...structuredClone(DEFAULT_PRINT), ...patch });

describe("en-têtes et pieds de page", () => {
  it("remplace les variables, en français ou en anglais", () => {
    expect(bandPreview("{titre} – {chemin} – {date}", ctx)).toBe("Révisions – S1 › Bio – 2 décembre 2026");
    expect(bandPreview("{title} p. {page}/{pages}", ctx, 2, 5)).toBe("Révisions p. 2/5");
    expect(bandPreview("{inconnue}", ctx)).toBe("{inconnue}");
  });

  it("transforme les numéros de page en compteurs CSS", () => {
    expect(bandParts("Page {page} sur {pages}", ctx)).toEqual([
      { text: "Page " },
      { counter: "page" },
      { text: " sur " },
      { counter: "pages" },
    ]);
    expect(bandContent("Page {page} sur {pages}", ctx)).toBe('"Page " counter(page) " sur " counter(pages)');
    expect(bandContent("   ", ctx)).toBeNull();
  });

  it("applique la typographie du document au texte, pas aux compteurs", () => {
    const french = (text: string) => text.replace(/ ([:?])/g, "\u00a0$1");
    expect(bandContent("{titre} : page {page} ?", { ...ctx, title: "Bilan : S1" }, undefined, french)).toBe(
      '"Bilan\u00a0: S1\u00a0: page " counter(page) "\u00a0?"',
    );
    expect(bandContent("{titre} : page {page}", ctx)).toBe('"Révisions : page " counter(page)');
  });

  it("échappe le texte saisi", () => {
    const css = bandContent('a"b\\c</style>{x}\nd', ctx)!;
    expect(css).toBe('"a\\"b\\\\c\\3c /style>\\7b x\\7d  d"');
    expect(css).not.toContain("</");
  });
});

describe("printCss", () => {
  it("laisse les pages de garde sans en-tête ni pied, et hors numérotation", () => {
    const s = settings({ footer: { left: "", center: "page {page} / {pages}", right: "" } });
    const css = printCss(s, ctx, 1, "", { coverPages: 1, lastPage: 3 });
    expect(css).toContain('@page nt-cover { @top-left { content: ""; }');
    expect(css).toMatch(/@page nt-cover \{.*@bottom-center \{ content: ""; \}/);
    // La page de garde compte 0 : la page suivante porte le numéro 1, et {pages} vaut le nombre donné.
    expect(css).toContain("@page :first { counter-increment: page 0; }");
    expect(css).toContain('"page " counter(page) " / " "3"');
    // Le titre de la page n'ajoute pas une feuille avant la page de garde.
    expect(css).toContain(".page > header { display: none; }");
    expect(printCss(s, ctx, 1, "", { coverPages: 1, bandsOnCover: true })).not.toContain("@page nt-cover {");
    // Sans page de garde : rien ne change.
    const plain = printCss(s, ctx, 1);
    expect(plain).not.toContain("counter-increment");
    expect(plain).not.toContain(".page > header");
    expect(plain).toContain('"page " counter(page) " / " counter(pages)');
  });

  it("règle le format, l'orientation et les marges", () => {
    const css = printCss(
      settings({ format: "A5", orientation: "landscape", margins: { top: 5, right: 6, bottom: 7, left: 8 } }),
      ctx,
    );
    expect(css).toContain("size: A5 landscape; margin: 5mm 6mm 7mm 8mm;");
  });

  it("définit toujours les six zones, vides au besoin (pas d'en-tête du navigateur)", () => {
    const css = printCss(settings({}), ctx);
    for (const box of ["top-left", "top-center", "top-right", "bottom-left", "bottom-right"])
      expect(css).toContain(`@${box} { content: ""; }`);
    expect(css).toContain('@bottom-center { content: counter(page) " / " counter(pages);');
  });

  it("fait commencer la numérotation au numéro choisi", () => {
    expect(printCss(settings({}), ctx, 0)).toContain("@page :first { counter-increment: page 0; }");
    expect(printCss(settings({}), ctx, 1)).not.toContain("counter-increment");
  });

  it("applique la typographie du style à l'en-tête et au pied de page", () => {
    const css = printCss(
      settings({ footer: { left: "", center: "{page}", right: "" } }),
      ctx,
      1,
      "font-style: italic;",
    );
    expect(css).toMatch(
      /@bottom-center \{ content: counter\(page\);[^}]*font-size: 8\.5pt;[^}]*font-style: italic; \}/,
    );
  });

  it("vide les zones de la première page si demandé", () => {
    expect(printCss(settings({ bandsOnFirstPage: false }), ctx)).toContain('@page :first { @top-left { content: ""; }');
    expect(printCss(settings({}), ctx)).not.toContain("@page :first");
  });

  it("masque le contenu choisi et règle la taille du texte", () => {
    const css = printCss(
      settings({
        showTitle: false,
        showCover: false,
        showTags: false,
        showIcon: false,
        fontSize: 13,
        breakBeforeH1: true,
      }),
      ctx,
    );
    expect(css).toContain(".page h1.title { display: none; }");
    expect(css).toContain(".cover { display: none; }");
    expect(css).toContain(".tags { display: none; }");
    expect(css).toContain(".page-icon { display: none; }");
    expect(css).toContain("font-size: 13pt");
    expect(css).toContain("break-before: page");
  });

  it("donne des règles @page extractibles même avec des accolades saisies", () => {
    const css = printCss(settings({ header: { left: "{x} } {", center: "", right: "" } }), ctx);
    const rules = pageRules(`.a { color: red }\n${css}\n.b { color: blue }`);
    expect(rules.startsWith("@page {")).toBe(true);
    expect(rules).not.toContain(".b {");
    expect(rules).not.toContain(".a {");
  });
});

describe("cleanPrintSettings", () => {
  it("garde les valeurs valides et remplace les autres", () => {
    const s = cleanPrintSettings({
      format: "B5",
      orientation: "landscape",
      margins: { top: 200, right: -3, bottom: "x", left: 12 },
      fontSize: 100,
      header: { left: "a", center: 3, right: "x".repeat(500) },
      showTitle: false,
    });
    expect(s.format).toBe("A4");
    expect(s.orientation).toBe("landscape");
    expect(s.margins).toEqual({ top: 60, right: 0, bottom: DEFAULT_PRINT.margins.bottom, left: 12 });
    expect(s.fontSize).toBe(24);
    expect(s.header).toEqual({ left: "a", center: "", right: "x".repeat(200) });
    expect(s.footer).toEqual(DEFAULT_PRINT.footer);
    expect(s.showTitle).toBe(false);
    expect(s.showCover).toBe(true);
  });

  it("repart des valeurs par défaut sans réglages", () => {
    expect(cleanPrintSettings(null)).toEqual(DEFAULT_PRINT);
  });
});

describe("impression sous Firefox", () => {
  it("découpe les pages avec Paged.js seulement sous Firefox", () => {
    expect(needsPagination("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0")).toBe(true);
    expect(needsPagination("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36")).toBe(
      false,
    );
  });
});

describe("compteurs laissés au navigateur sous Firefox", () => {
  const css = [
    "@page { margin: 10mm; @top-left { content: counter(page); } }",
    "@page :first { counter-increment: page 3; }",
    "html .page { counter-reset: nt-h1 nt-h2 !important; color: red !important; }",
    "html .page .h1 { counter-increment: nt-h1 !important; counter-set: nt-h2 0 !important; }",
    'html .page .h1::before { content: counter(nt-h1) ". ; " ; }',
    "@media print { .x { counter-increment: y; } }",
  ].join("\n");
  const { css: rest, counters } = nativeCounters(css, (s) => s === "html .page");

  it("retire les compteurs des règles ordinaires, et seulement eux", () => {
    expect(rest).toContain("@page { margin: 10mm; @top-left { content: counter(page); } }");
    expect(rest).toContain("@page :first { counter-increment: page 3; }");
    expect(rest).toContain("@media print { .x { counter-increment: y; } }");
    expect(rest).toContain("html .page { color: red !important; }");
    expect(rest).toContain('html .page .h1::before { content: counter(nt-h1) ". ; " ; }');
    expect(rest).not.toContain("counter-reset: nt-h1");
    expect(rest).not.toContain("counter-set");
  });

  it("met la remise à zéro du texte sur body et garde les autres sur leur sélecteur", () => {
    expect(counters).toContain("body { counter-reset: nt-h1 nt-h2 !important; }");
    expect(counters).toContain(
      "html .page .h1 { counter-increment: nt-h1 !important; counter-set: nt-h2 0 !important; }",
    );
    expect(counters).toContain("[data-split-from]");
    expect(nativeCounters(".a { color: red; }", () => false)).toEqual({ css: ".a { color: red; }", counters: "" });
  });
});
