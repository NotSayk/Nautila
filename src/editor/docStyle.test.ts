import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  DOC_THEMES as SERVER_THEMES,
  DOC_FONTS as SERVER_FONTS,
  pageStyle,
  styleProblems,
} from "../../server/docstyle.mjs";
import { DOC_FONTS } from "./docFonts";
import {
  applyDocStyleChange,
  cleanDocStyle,
  docContentWidth,
  docStyleMap,
  docText,
  docStyleBands,
  docStyleCss,
  isDefaultDocStyle,
  mergeDocStyle,
  readDocStyle,
  resolveDocStyle,
  THEMES,
  type DocStyle,
} from "./docStyle";
import { readSheetSettings, writeDocLayout } from "./sheetSettings";

describe("style du document", () => {
  it("ne garde que les valeurs reconnues", () => {
    expect(
      cleanDocStyle({
        theme: "inconnu",
        fonts: { body: "comic", headings: "tinos" },
        fontSize: 200,
        textColor: "red",
        accentColor: "#2563EB",
        headings: { h1: { size: 18, color: "#ff0000", font: "x" }, h9: { size: 3 } },
        table: { borders: "horizontal", stripes: "oui" },
        footer: { center: "{page}" },
        autre: 1,
      }),
    ).toEqual({
      fonts: { headings: "tinos" },
      fontSize: 24,
      accentColor: "#2563eb",
      headings: { h1: { size: 18, color: "#ff0000" } },
      table: { borders: "horizontal" },
      footer: { left: "", center: "{page}", right: "" },
    });
    expect(cleanDocStyle(null)).toEqual({});
  });

  it("fusionne une modification partielle ; null rend la valeur du thème", () => {
    const base = cleanDocStyle({ fonts: { body: "inter", code: "jetbrains-mono" }, fontSize: 11, align: "justify" });
    const next = mergeDocStyle(base, {
      fonts: { body: "lora" },
      fontSize: null,
      headings: { h2: { color: "#112233" } },
    });
    expect(next).toEqual({
      fonts: { body: "lora", code: "jetbrains-mono" },
      align: "justify",
      headings: { h2: { color: "#112233" } },
    });
  });

  it("applique le thème puis les valeurs propres du document", () => {
    const style = resolveDocStyle({
      theme: "rapport-sobre",
      footer: { left: "", center: "page {page} / {pages}", right: "" },
    });
    expect(style.fonts?.body).toBe("tinos");
    expect(style.align).toBe("justify");
    expect(style.footer?.center).toBe("page {page} / {pages}");
    expect(docStyleBands(style)?.footer.center).toBe("page {page} / {pages}");
  });

  it("ne change rien au rendu d'une page sans style (rétrocompatibilité)", () => {
    for (const style of [{}, { theme: "nautila" as const }]) {
      expect(isDefaultDocStyle(style)).toBe(true);
      expect(docStyleCss(style, "editor", ".nt-ds")).toBe("");
      expect(docStyleCss(style, "export", "html body")).toBe("");
      expect(docStyleBands(style)).toBeNull();
    }
    expect(isDefaultDocStyle({ theme: "moderne" })).toBe(false);
  });

  it("produit les mêmes réglages pour l'éditeur et le PDF", () => {
    const style = { theme: "rapport-sobre" as const, inlineCode: "plain" as const };
    const editor = docStyleCss(style, "editor", ".nt-ds.nt-ds");
    const pdf = docStyleCss(style, "export", "html body");
    for (const css of [editor, pdf]) {
      expect(css).toContain('"NT Tinos"');
      expect(css).toContain("text-align: justify");
      expect(css).toContain("background: none");
    }
    expect(pdf).toContain("!important");
    expect(pdf).toContain("font-size: 12pt !important");
    expect(editor).not.toContain("!important");
  });

  it("range thème, valeurs, marges et premier numéro au bon endroit du document", () => {
    const doc = new Y.Doc();
    applyDocStyleChange(doc, {
      theme: "rapport-sobre",
      style: {
        footer: { center: "page {page}" },
        margins: { top: 30, right: 20, bottom: 30, left: 20 },
        firstPageNumber: 3,
      },
    });
    expect(readDocStyle(doc)).toEqual({
      theme: "rapport-sobre",
      footer: { left: "", center: "page {page}", right: "" },
    });
    expect(readSheetSettings(doc).margins).toEqual({ top: 30, right: 20, bottom: 30, left: 20 });
    expect(readSheetSettings(doc).firstNumber).toBe(3);
    // Thème changé : les valeurs propres restent ; style null : tout est retiré.
    applyDocStyleChange(doc, { theme: "moderne" });
    expect(readDocStyle(doc).theme).toBe("moderne");
    expect(readDocStyle(doc).footer?.center).toBe("page {page}");
    applyDocStyleChange(doc, { theme: null, style: null });
    expect(readDocStyle(doc)).toEqual({});
  });

  it("garde tel quel ce qu'il ne connaît pas en modifiant le style", () => {
    const doc = new Y.Doc();
    const stored = {
      toc: { depth: 2 },
      table: { width: "full", borders: "all", header: "shaded", futur: { a: 1 } },
      headings: { h1: { pageBreakBefore: "always", couleur: "#123456" } },
      cleInconnue: [1, "deux"],
      fontSize: 99,
    };
    docStyleMap(doc).set("theme", "theme-a-venir");
    for (const [k, v] of Object.entries(stored)) docStyleMap(doc).set(k, v);
    // Une modification d'une autre clé ne touche pas au reste, même invalide pour cette version.
    applyDocStyleChange(doc, { style: { lineHeight: 1.5, table: { stripes: true } } });
    expect(docStyleMap(doc).toJSON()).toEqual({
      ...stored,
      theme: "theme-a-venir",
      lineHeight: 1.5,
      table: { ...stored.table, stripes: true },
    });
    // null retire une clé, même inconnue.
    applyDocStyleChange(doc, { style: { cleInconnue: null } as never });
    expect(docStyleMap(doc).get("cleInconnue")).toBeUndefined();
    expect(docStyleMap(doc).get("theme")).toBe("theme-a-venir");
    // La lecture, elle, ne retient que ce que cette version sait appliquer.
    expect(readDocStyle(doc).table).toEqual({ width: "full", borders: "all", header: "shaded", stripes: true });
  });

  it("teinte l'en-tête « shaded » du gris des tableaux, quelle que soit la couleur d'accent", () => {
    for (const accentColor of ["#c0392b", "#2266aa"]) {
      const style = cleanDocStyle({ accentColor, table: { header: "shaded" } });
      expect(docStyleCss(style, "export", "S")).toMatch(/tr:first-child > :is\(td, th\) \{[^}]*background: #f7f7f5/);
      expect(docStyleCss(style, "editor", "S")).toContain("background: var(--color-panel, #f7f7f5)");
    }
  });

  it("met les tableaux pleine largeur à la largeur du texte dans l'éditeur aussi", () => {
    // (BlockNote leur impose « width: auto !important »)
    expect(docStyleCss(cleanDocStyle({ table: { width: "full" } }), "editor", "S")).toContain(
      'S .bn-editor [data-content-type="table"]:not([data-table-width]) table { width: 100% !important; }',
    );
  });

  it("lit la langue du document et la coupure des mots", () => {
    expect(cleanDocStyle({ lang: "FR-ca", hyphenate: false })).toEqual({ lang: "fr-ca", hyphenate: false });
    expect(cleanDocStyle({ lang: "français", hyphenate: "oui" })).toEqual({});
    // Langue : celle de l'interface par défaut ; coupure : oui quand le texte est justifié.
    expect(docText({}, "fr")).toEqual({ lang: "fr", hyphenate: false });
    expect(docText({ lang: "en" }, "fr")).toEqual({ lang: "en", hyphenate: false });
    expect(docText({ align: "justify" }, "fr")).toEqual({ lang: "fr", hyphenate: true });
    expect(docText({ theme: "rapport-sobre" }, "fr")).toEqual({ lang: "fr", hyphenate: true });
    expect(docText({ theme: "rapport-sobre", hyphenate: false }, "fr")).toEqual({ lang: "fr", hyphenate: false });
    expect(docText({ hyphenate: true }, "en")).toEqual({ lang: "en", hyphenate: true });
  });

  it("coupe les mots du texte courant seulement, et garde au code en ligne sa chasse", () => {
    const css = (style: DocStyle, target: "editor" | "export") => docStyleCss(cleanDocStyle(style), target, "S");
    const justified = css({ align: "justify" }, "export");
    expect(justified).toContain("S .page p, S .page li, S .page blockquote, S .page dd { hyphens: auto !important;");
    expect(justified).toContain("hyphenate-limit-chars: 6 3 3 !important");
    expect(justified).toMatch(/S \.page :is\(h1, [^)]*td, th, pre, code, figcaption[^)]*\)[^{]*\{ hyphens: manual/);
    // Code en ligne d'un texte justifié : pas d'espacement de justification à l'intérieur.
    expect(justified).toContain("S .page :not(pre) > code { text-justify: none !important; }");
    expect(css({ align: "justify" }, "editor")).toContain("code { text-justify: none; }");
    expect(css({}, "export")).not.toContain("text-justify");
    // Désactivée : plus de coupure, même justifié ; activée sans justification.
    const off = css({ align: "justify", hyphenate: false }, "export");
    expect(off).not.toContain("hyphens: auto");
    expect(off).toContain("hyphens: manual");
    expect(css({ hyphenate: true }, "export")).toContain("hyphens: auto");
    expect(css({ align: "left" }, "export")).not.toContain("hyphens");
  });

  it("calcule la largeur du texte d'une feuille (images en pourcentage)", () => {
    const doc = new Y.Doc();
    writeDocLayout(doc, "a4");
    expect(docContentWidth(doc)).toBe(Math.round(((210 - 32) * 96) / 25.4));
    applyDocStyleChange(doc, { theme: "rapport-sobre" });
    expect(docContentWidth(doc)).toBe(Math.round(((210 - 50) * 96) / 25.4));
  });
});

describe("style du document côté serveur (MCP)", () => {
  it("garde les mêmes thèmes et polices que l'application", () => {
    for (const [key, theme] of Object.entries(THEMES)) {
      const server = SERVER_THEMES[key as keyof typeof SERVER_THEMES];
      expect(server.description).toBe(theme.description);
      expect(cleanDocStyle(server.style)).toEqual(cleanDocStyle(theme.style));
      expect(server.style).toEqual(theme.style);
    }
    expect(Object.keys(SERVER_THEMES)).toEqual(Object.keys(THEMES));
    expect(Object.keys(SERVER_FONTS)).toEqual(Object.keys(DOC_FONTS));
  });

  it("signale les champs et valeurs refusés", () => {
    expect(styleProblems({ footer: { center: "{page}" }, fonts: { body: "tinos" }, fontSize: 11 })).toEqual([]);
    expect(styleProblems({ fonts: { body: "comic" }, colour: "#000000", textColor: "noir", fontSize: "12" })).toEqual([
      'fonts.body : valeur inconnue "comic" (possibles : tinos, source-serif, garamond, lora, arimo, inter, source-sans, jetbrains-mono)',
      "colour : champ inconnu",
      "textColor : couleur #rrggbb attendue",
      "fontSize : un nombre est attendu",
    ]);
    expect(styleProblems({ margins: { top: 10 } })).toEqual(["margins : top, right, bottom, left sont tous attendus"]);
  });

  it("règle sommaire, largeur des tableaux et saut de page avant les titres de niveau 1", () => {
    expect(
      cleanDocStyle({
        toc: { depth: 2 },
        table: { width: "full" },
        headings: { h1: { pageBreakBefore: "auto" }, h2: { pageBreakBefore: "always" } },
      }),
    ).toEqual({ toc: { depth: 2 }, table: { width: "full" }, headings: { h1: { pageBreakBefore: "auto" } } });
    expect(cleanDocStyle({ toc: { depth: 9 }, table: { width: "large" }, headings: { h1: { pageBreakBefore: "oui" } } })).toEqual({
      toc: { depth: 6 },
    });
    expect(styleProblems({ toc: { depth: 3 }, table: { width: "auto" }, headings: { h1: { pageBreakBefore: "never" } } })).toEqual([]);
    expect(styleProblems({ lang: "fr", hyphenate: false })).toEqual([]);
    expect(styleProblems({ lang: "fr-CA" })).toEqual([]);
    expect(styleProblems({ lang: "français", hyphenate: "non" })).toEqual([
      "lang : étiquette de langue attendue (fr, en, fr-CA…)",
      "hyphenate : true ou false est attendu",
    ]);
    expect(styleProblems({ headings: { h1: { pageBreakBefore: "parfois" } } })).toEqual([
      'headings.h1.pageBreakBefore : valeur inconnue "parfois" (possibles : always, auto, never)',
    ]);

    const css = (style: Record<string, unknown>, target: "editor" | "export") => docStyleCss(cleanDocStyle(style), target, "S");
    // Profondeur : seulement les sommaires sans niveaux propres.
    expect(css({ toc: { depth: 2 } }, "export")).toContain('.page .toc:not([data-levels]) a[data-level="3"]');
    expect(css({ toc: { depth: 2 } }, "editor")).toContain(".toc:not([data-levels])");
    // Pleine largeur : seulement les tableaux sans largeur propre.
    expect(css({ table: { width: "full" } }, "export")).toMatch(/\.page \.table > table:not\(\[data-width\]\)[^{]*\{[^}]*width: ?100%/);
    // Titres de niveau 1 : « always » à l'impression, jamais juste après la page de garde.
    const always = css({ headings: { h1: { pageBreakBefore: "always" } } }, "export");
    expect(always).toContain("@media print");
    expect(always).toContain("h2.h1:not(header + h2.h1)");
    expect(always).toContain("break-before: page");
    expect(css({ headings: { h1: { pageBreakBefore: "auto" } } }, "export")).not.toContain("break-before");
    expect(css({ headings: { h1: { pageBreakBefore: "never" } } }, "export")).toBe("");
  });

  it("donne le style effectif d'une page, modifications en attente comprises", () => {
    const doc = new Y.Doc();
    applyDocStyleChange(doc, { style: { fontSize: 13 } });
    const read = pageStyle(doc, [
      { id: "e", theme: "rapport-sobre", style: { footer: { center: "p. {page}" }, firstPageNumber: 0 } },
    ]);
    expect(read.theme).toBe("rapport-sobre");
    expect(read.document).toEqual({ fontSize: 13, footer: { center: "p. {page}" } });
    expect(read.effective.fontSize).toBe(13);
    expect(read.effective.fonts.body).toBe("tinos");
    expect(read.effective.footer).toEqual({ left: "", center: "p. {page}", right: "" });
    expect(read.effective.firstPageNumber).toBe(0);
    expect(read.pending).toBeTruthy();
    expect(pageStyle(null).theme).toBe("nautila");
  });
});
