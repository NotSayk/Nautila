import { describe, expect, it } from "vitest";
import type { Key } from "../i18n";
import {
  anchorId,
  codeKey,
  collectNeeds,
  emptySources,
  escapeHtml,
  EXPORT_CSS,
  isLeadIn,
  renderBlocksHtml,
  renderPageHtml,
  type ExportBlock,
  type ExportPage,
  type ExportSources,
} from "./html";

// Libellés de l'interface (i18n.ts dépend du store, qui demande un navigateur).
const LABELS: Partial<Record<Key, string>> = {
  untitled: "Sans titre",
  question: "Question",
  answer: "Réponse",
  audioNote: "Enregistrement audio",
  name: "Nom",
  toc: "Sommaire",
  exportMissingPage: "page introuvable",
  exportDownload: "Télécharger",
  exportTooLarge: "(trop volumineux pour être intégré)",
};
const t = (key: Key) => LABELS[key] ?? key;
const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: value, styles });
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const BLOCKS: ExportBlock[] = [
  { id: "toc1", type: "toc" },
  { id: "h1", type: "heading", props: { level: 1 }, content: [text("Introduction & <but>")] },
  {
    id: "p1",
    type: "paragraph",
    props: { textColor: "red", backgroundColor: "yellow" },
    content: [
      text("Gras", { bold: true }),
      text(" et "),
      { type: "math", props: { latex: "x^2" } },
      text(" voir "),
      { type: "pageLink", props: { pageId: "other" } },
      text(" "),
      { type: "pageLink", props: { pageId: "gone" } },
      text(" "),
      { type: "cite", props: { key: "knuth84" } },
      text(" "),
      { type: "link", href: "https://example.com", content: [text("lien")] },
      { type: "link", href: "javascript:alert(1)", content: [text(" piège")] },
    ],
  },
  { id: "empty", type: "paragraph", content: [] },
  { id: "fffc", type: "paragraph", content: [text("￼")] },
  { id: "b1", type: "bulletListItem", content: [text("un")], children: [] },
  { id: "b2", type: "bulletListItem", content: [] },
  { id: "b3", type: "bulletListItem", content: [text("deux")] },
  { id: "n1", type: "numberedListItem", props: { start: 3 }, content: [text("trois")] },
  { id: "c1", type: "checkListItem", props: { checked: true }, content: [text("fait")] },
  { id: "c2", type: "checkListItem", props: { checked: false }, content: [text("à faire")] },
  {
    id: "tg",
    type: "toggleListItem",
    content: [text("Replié")],
    children: [{ id: "tgc", type: "paragraph", content: [text("caché")] }],
  },
  {
    id: "h2",
    type: "heading",
    props: { level: 2, isToggleable: true },
    content: [text("Section")],
    children: [{ id: "h2c", type: "paragraph", content: [text("dedans")] }],
  },
  { id: "q", type: "quote", content: [text("Citation")] },
  { id: "code", type: "codeBlock", props: { language: "javascript" }, content: [text("const a = 1 < 2;")] },
  { id: "code2", type: "codeBlock", props: { language: "text" }, content: [text("brut <b>")] },
  {
    id: "tbl",
    type: "table",
    props: { rowHeights: ",80" },
    content: {
      type: "tableContent",
      headerRows: 1,
      columnWidths: [120, undefined],
      rows: [
        { cells: [{ type: "tableCell", content: [text("A")], props: {} }, [text("B")]] },
        { cells: [{ type: "tableCell", content: [text("1")], props: { backgroundColor: "blue" } }, [text("2")]] },
      ],
    },
  },
  {
    id: "img",
    type: "image",
    props: { url: "nautila-file:img", caption: "Légende", previewWidth: 300, textAlignment: "center", float: "left" },
  },
  { id: "img2", type: "image", props: { url: "" } },
  { id: "aud", type: "audio", props: { url: "nautila-file:aud", name: "cours.webm" } },
  { id: "note", type: "audioNote", props: { url: "nautila-file:aud" } },
  { id: "file", type: "file", props: { url: "nautila-file:doc", name: "plan.docx" } },
  {
    id: "pdf",
    type: "pdf",
    props: {
      url: "nautila-file:pdf",
      name: "cours.pdf",
      highlights: JSON.stringify([
        { id: "a", page: 4, text: "deuxième", rects: [] },
        { id: "b", page: 2, text: "premier", rects: [] },
      ]),
    },
  },
  {
    id: "sk",
    type: "sketch",
    props: {
      strokes: JSON.stringify([
        { d: "M1 2 L3 4", color: "currentColor" },
        { d: "M5 6 L7 8", color: "#d44c47" },
        { d: '"><script>', color: "#000" },
      ]),
    },
  },
  { id: "m1", type: "mathBlock", props: { latex: "\\int_0^1 x\\,dx", numbered: true } },
  { id: "m2", type: "mathBlock", props: { latex: "a+b", numbered: false } },
  { id: "m3", type: "mathBlock", props: { latex: "e=mc^2", numbered: true } },
  { id: "m4", type: "mathBlock", props: { latex: "" } },
  { id: "fc", type: "flashcard", props: { front: "Capitale ?", back: "Paris" } },
  { id: "co", type: "callout", props: { icon: "⚠️" }, content: [text("Attention")] },
  {
    id: "cols",
    type: "columnList",
    children: [
      {
        id: "col1",
        type: "column",
        props: { width: 1 },
        children: [{ id: "cp1", type: "paragraph", content: [text("gauche")] }],
      },
      {
        id: "col2",
        type: "column",
        props: { width: 2 },
        children: [{ id: "cp2", type: "paragraph", content: [text("droite")] }],
      },
    ],
  },
  { id: "sy", type: "syncedBlock", props: { sourceId: "src" } },
  { id: "db", type: "databaseEmbed", props: { pageId: "base" } },
  { id: "hr", type: "divider" },
  { id: "pb", type: "pageBreak" },
  { id: "bib", type: "bibliography" },
];

function sources(): ExportSources {
  const s = emptySources();
  s.files.set("nautila-file:img", { name: "photo.png", mime: "image/png", data: PNG });
  s.files.set("nautila-file:aud", { name: "cours.webm", mime: "audio/webm", data: "AAAA" });
  s.files.set("nautila-file:doc", { name: "plan.docx", mime: "application/msword", data: "AAAA" });
  s.files.set("nautila-file:pdf", { name: "cours.pdf", mime: "application/pdf", data: "A".repeat(8 * 1024 * 1024) });
  s.files.set("nautila-file:cover", { name: "c.png", mime: "image/png", data: PNG });
  s.pages.set("other", { title: "Autre page", icon: "📘" });
  s.pages.set("base", { title: "Ma base", icon: null });
  s.pages.set("row2", { title: "Ligne liée", icon: null });
  s.refs = [
    { key: "knuth84", author: "Donald E. Knuth", title: "The TeXbook", year: "1984", bibtex: "" },
    { key: "unused", author: "Personne", title: "Rien", year: "2000", bibtex: "" },
  ];
  s.synced.set("src", [
    { id: "sh", type: "heading", props: { level: 3 }, content: [text("Synchronisé")] },
    { id: "sp", type: "paragraph", content: [text("contenu partagé")] },
    { id: "loop", type: "syncedBlock", props: { sourceId: "src" } },
  ]);
  s.databases.set("base", {
    title: "Ma base",
    icon: "🗂️",
    props: [
      { id: "st", name: "Statut", type: "select", options: [{ id: "o1", name: "Fini", color: "green" }] },
      { id: "ok", name: "Validé", type: "checkbox" },
      { id: "rel", name: "Lien", type: "relation" },
    ],
    rows: [
      {
        id: "r1",
        title: "Ligne 1",
        icon: null,
        cover: null,
        props: { st: "o1", ok: true, rel: ["row2"] },
        position: 1,
        created_at: 0,
        updated_at: 0,
      },
    ],
  });
  s.code.set(codeKey("javascript", "const a = 1 < 2;"), [
    [
      { content: "const", color: "#D73A49" },
      { content: " a = 1 < 2;", color: "#24292E" },
    ],
  ]);
  return s;
}

const PAGE: ExportPage = {
  title: `Cours & "révisions" <1>`,
  icon: "🧪",
  tags: ["maths", "a&b"],
  font: "serif",
  small: true,
  wide: false,
  cover: "nautila-file:cover",
};

describe("renderPageHtml", () => {
  const html = renderPageHtml(PAGE, BLOCKS, sources(), t, "fr");

  it("produit un document autonome en thème clair", () => {
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain('<html lang="fr">');
    expect(html).toContain("<style>");
    expect(html).toContain("color-scheme: light");
    expect(html).toContain("@page");
    expect(html).toContain("@media print");
    expect(html).toContain("break-inside: avoid");
    expect(html).toContain("print-color-adjust: exact");
    expect(html).not.toMatch(/<script|<link /);
  });

  it("échappe le titre et affiche icône, étiquettes, couverture, police", () => {
    expect(html).toContain("<title>Cours &amp; &quot;révisions&quot; &lt;1&gt;</title>");
    expect(html).toContain('<h1 class="title">Cours &amp; &quot;révisions&quot; &lt;1&gt;</h1>');
    expect(html).toContain('<div class="page-icon">🧪</div>');
    expect(html).toContain("#maths");
    expect(html).toContain("#a&amp;b");
    expect(html).toContain(`<div class="cover"><img src="data:image/png;base64,${PNG}"`);
    expect(html).toContain("Georgia");
    expect(html).toMatch(/class="page small has-cover"/);
  });

  it("n'exporte ni adresse interne ni caractère parasite", () => {
    expect(html).not.toContain("nautila-file:");
    expect(html).not.toContain("￼");
    expect(html).not.toContain("#/page/");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<script>");
  });

  it("rend les formules en MathML, numérotées dans l'ordre", () => {
    expect(html).toContain("<math");
    expect(html).toContain('display="block"');
    expect(html).toContain('<span class="eq-number">(1)</span>');
    expect(html).toContain('<span class="eq-number">(2)</span>');
    expect(html).not.toContain('<span class="eq-number">(3)</span>');
    expect(html).not.toContain("<code>$");
  });

  it("intègre images et audio en data:, et décrit les fichiers joints", () => {
    expect(html).toContain(`<img src="data:image/png;base64,${PNG}" alt="Légende" style="width:300px">`);
    expect(html).toContain("<figcaption>Légende</figcaption>");
    // Habillage : l'image flotte, le texte l'entoure (ancre pour la table des figures : elle a une légende).
    expect(html).toMatch(/<figure id="[^"]+" class="image center float-left">/);
    expect(html).toContain('<audio controls preload="metadata" src="data:audio/webm;base64,AAAA">');
    expect(html).toContain("Enregistrement audio");
    expect(html).toContain('href="data:application/msword;base64,AAAA" download="plan.docx"');
    // PDF trop volumineux : nom et surlignages, sans lien intégré.
    expect(html).toContain("📄 cours.pdf");
    expect(html).not.toContain("data:application/pdf");
    expect(html).toContain(t("exportTooLarge"));
    expect(html.indexOf("premier")).toBeLessThan(html.indexOf("deuxième"));
    expect(html).toContain('<span class="pdf-page">p. 2</span>');
  });

  it("génère le sommaire avec des ancres vers les titres", () => {
    expect(html).toContain('<nav class="toc"');
    expect(html).toContain(`href="#${anchorId("h1")}"`);
    expect(html).toContain(`<h2 id="${anchorId("h1")}" class="h1">Introduction &amp; &lt;but&gt;</h2>`);
    expect(html).toContain(`href="#${anchorId("sh")}"`);
    expect(html.indexOf('<nav class="toc"')).toBeLessThan(html.indexOf(`id="${anchorId("h1")}"`));
  });

  it("résout citations, bibliographie et liens entre pages", () => {
    expect(html).toContain("(Knuth, 1984)");
    expect(html).toContain("Donald E. Knuth (1984). <em>The TeXbook</em>.");
    expect(html).not.toContain("Personne");
    expect(html).toContain('<span class="page-ref">📘 Autre page</span>');
    expect(html).toContain(t("exportMissingPage"));
    expect(html).toContain('<a href="https://example.com">lien</a>');
  });

  it("garde couleurs, listes, cases, blocs repliables ouverts, tableaux", () => {
    expect(html).toContain('style="color:#e03e3e;background:#fbf3db');
    expect(html).toContain("<strong>Gras</strong>");
    expect(html).toContain("<ul><li>un</li><li>deux</li></ul>");
    expect(html).toContain('<ol start="3"><li>trois</li></ol>');
    expect(html).toContain('<ul class="checklist"><li class="done"><span class="check on">✓</span>');
    expect(html).toContain('<details open class="toggle"><summary>Replié</summary>');
    expect(html).toContain('<details open class="toggle"><summary><h3');
    expect(html).toContain("<thead><tr><th>A</th><th>B</th></tr></thead>");
    expect(html).toContain('<td style="background:#ddebf1');
    expect(html).toContain('<col style="width:120px">');
    // Ligne agrandie dans l'éditeur.
    expect(html).toContain('<tbody><tr style="height:80px"><td');
  });

  it("colore le code et échappe le code brut", () => {
    expect(html).toContain('<span style="color:#D73A49">const</span>');
    expect(html).toContain("a = 1 &lt; 2;");
    expect(html).toContain("brut &lt;b&gt;");
  });

  it("rend les blocs propres à Nautila", () => {
    expect(html).toContain('<span class="fc-label">Question</span><div>Capitale\u202f?</div>');
    expect(html).toContain('<span class="fc-label">Réponse</span><div>Paris</div>');
    expect(html).toContain('<div class="callout"><span class="callout-icon">⚠️</span>');
    expect(html).toContain('<div class="columns"><div class="column" style="flex:1 1 0">');
    expect(html).toContain('style="flex:2 1 0"');
    expect(html).toContain("contenu partagé");
    expect(html.match(/contenu partagé/g)).toHaveLength(1);
    expect(html).toContain('stroke="#000000"');
    expect(html).toContain('stroke="#d44c47"');
    expect(html).toContain('width="800" height="360"');
    expect(html).not.toContain("currentColor");
    expect(html).toContain('<div class="db-title">🗂️ Ma base</div>');
    expect(html).toContain('<span class="tag tag-green">Fini</span>');
    expect(html).toContain("<td>Ligne liée</td>");
    expect(html).toContain('<div class="page-break"></div>');
    expect(html).toContain("<hr>");
  });

  it("découpe les sections (paysage, deux colonnes) et rend les notes en fin de document", () => {
    const body = renderBlocksHtml(
      [
        { id: "a", type: "paragraph", content: [text("Avant"), { type: "footnote", props: { text: "Note <1>" } }] },
        { id: "s", type: "sectionBreak", props: { orientation: "landscape", columns: 2 } },
        { id: "b", type: "paragraph", content: [text("Large"), { type: "footnote", props: { text: "Deux" } }] },
      ],
      emptySources(),
      t,
    );
    expect(body).toContain('<sup class="fn-ref"><a href="#fn-1" id="fnref-1">1</a></sup>');
    expect(body).toContain('<section class="nt-section nt-land nt-cols"><p>Large<sup class="fn-ref"><a href="#fn-2"');
    expect(body).toContain('<li id="fn-1">Note &lt;1&gt; <a href="#fnref-1"');
    expect(body.indexOf("footnotes")).toBeGreaterThan(body.indexOf("Large"));
  });

  it("numérote le sommaire avec les pages des feuilles, pointillés compris", () => {
    const blocks: ExportBlock[] = [
      { id: "toc", type: "toc" },
      { id: "h1", type: "heading", props: { level: 1 }, content: [text("Un")] },
      { id: "h2", type: "heading", props: { level: 1 }, content: [text("Deux")] },
    ];
    const body = renderBlocksHtml(blocks, { ...emptySources(), tocPages: { h1: 1, h2: 4 } }, t);
    expect(body).toContain('<span class="toc-text">Un</span><span class="toc-leader"></span><span class="toc-page">1</span>');
    expect(body).toContain('<span class="toc-page">4</span>');
    expect(renderBlocksHtml(blocks, emptySources(), t)).not.toContain("toc-page");
  });

  it("limite le sommaire aux niveaux demandés, sans les titres exclus, sous son propre titre", () => {
    const h = (id: string, level: number, label: string, props: Record<string, unknown> = {}) => ({
      id,
      type: "heading",
      props: { level, ...props },
      content: [text(label)],
    });
    const blocks: ExportBlock[] = [
      { id: "toc", type: "toc", props: { minLevel: 1, maxLevel: 2, title: "Table des matières" } },
      h("r", 1, "Remerciements", { tocExclude: true }),
      h("a", 1, "Introduction"),
      h("b", 2, "Contexte"),
      h("c", 3, "Détail"),
    ];
    const body = renderBlocksHtml(blocks, emptySources(), t);
    expect(body).toContain('<h2 class="h1 toc-title">Table des matières</h2><nav class="toc" data-levels="1-2" aria-label="Table des matières">');
    const nav = body.slice(body.indexOf("<nav"), body.indexOf("</nav>"));
    expect(nav).toContain("Introduction");
    expect(nav).toContain("Contexte");
    expect(nav).not.toContain("Détail");
    expect(nav).not.toContain("Remerciements");
    // Le titre du sommaire n'y figure pas lui-même, mais le titre exclu reste dans le document.
    expect(nav).not.toContain("Table des matières</span>");
    expect(body).toContain("Remerciements</h2>");
    // Sans option : tous les titres, comme avant.
    const plain = renderBlocksHtml([{ id: "toc", type: "toc" }, h("a", 1, "Un"), h("c", 4, "Quatre")], emptySources(), t);
    expect(plain).toContain('<nav class="toc" aria-label="Sommaire">');
    expect(plain).toContain("Quatre</span>");
  });

  it("règle la largeur du tableau et de ses colonnes, et garde entier un petit tableau", () => {
    const row = (...cells: string[]) => ({ cells: cells.map((c) => [text(c)]) });
    const table = (n: number, props: Record<string, unknown> = {}, columnWidths: (number | undefined)[] = [undefined, undefined]): ExportBlock => ({
      id: `t${n}`,
      type: "table",
      props,
      content: { type: "tableContent", headerRows: 1, columnWidths, rows: [row("A", "B"), ...Array.from({ length: n }, (_, k) => row(`${k}`, "x"))] },
    });
    const wide = renderBlocksHtml([table(8, { tableWidth: 100 }, [300, 100])], emptySources(), t);
    expect(wide).toContain('style="width:100%;table-layout:fixed" data-width="100"');
    expect(wide).toContain('<col style="width:75%"><col style="width:25%">');
    expect(wide).not.toContain("nt-keep");
    const small = renderBlocksHtml([table(6)], emptySources(), t);
    expect(small).toContain('<div class="table nt-keep">');
    expect(small).not.toContain("data-width");
  });

  it("marque les images à ajuster ou flottantes pour la mise en page du PDF", () => {
    const img = (id: string, props: Record<string, unknown>): ExportBlock => ({
      id,
      type: "image",
      props: { url: "https://exemple.fr/a.png", ...props },
    });
    const body = renderBlocksHtml([img("a", { fit: 70 }), img("b", { defer: true }), img("c", {})], emptySources(), t);
    expect(body).toMatch(/<figure[^>]* data-fit="70"/);
    expect(body).toMatch(/<figure[^>]* data-defer=""/);
    expect(body.match(/data-(fit|defer)/g)).toHaveLength(2);
  });

  it("garde en % la largeur d'une image donnée en %", () => {
    const img = (id: string, props: Record<string, unknown>): ExportBlock => ({
      id,
      type: "image",
      props: { url: "https://exemple.fr/a.png", ...props },
    });
    const body = renderBlocksHtml(
      [
        img("pct", { previewWidth: 673, relWidth: 100, relWidthPx: 673 }),
        img("px", { previewWidth: 300 }),
        img("moved", { previewWidth: 420, relWidth: 100, relWidthPx: 673 }),
      ],
      emptySources(),
      t,
    );
    expect(body).toContain("width:100%");
    expect(body).toContain("width:300px");
    expect(body).toContain("width:420px");
  });

  it("applique les commentaires gardés qu'il reconnaît et n'imprime pas les autres", () => {
    const body = renderBlocksHtml(
      [
        { id: "c1", type: "comment", props: { text: " image: largeur 50% " } },
        { id: "i", type: "image", props: { url: "https://exemple.fr/a.png" } },
        { id: "c2", type: "comment", props: { text: " note perso " } },
      ],
      emptySources(),
      t,
    );
    expect(body).toContain("width:50%");
    expect(body).not.toContain("note perso");
  });

  it("applique la typographie de la langue du document, pas celle de l'interface", () => {
    const page = { ...PAGE, title: "Bilan : étape 1" };
    const blocks: ExportBlock[] = [
      { id: "h", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Partie 1 : contexte", styles: {} }] },
      {
        id: "p",
        type: "paragraph",
        props: {},
        content: [
          { type: "text", text: "Le développement est-il fini ? Lancez ", styles: {} },
          { type: "text", text: "php spark migrate : ok ?", styles: { code: true } },
          { type: "text", text: " puis ", styles: {} },
          { type: "text", text: "php spark --all src/app", styles: { code: true } },
          { type: "text", text: " à 10:30 ; « vite » !", styles: {} },
        ],
      },
    ];
    const body = (html: string) => html.slice(html.indexOf("<main"));
    const fr = body(renderPageHtml(page, blocks, emptySources(), t, "en", "", { lang: "fr", hyphenate: true }));
    expect(fr).toContain("Bilan\u00a0: étape 1");
    expect(fr).toContain("Partie 1\u00a0: contexte");
    expect(fr).toContain("fini\u202f?");
    expect(fr).toContain("<code>php spark migrate : ok ?</code>");
    // Option de commande : ne passe pas à la ligne après ses traits d'union.
    expect(fr).toContain('<code>php spark <span class="nt-nobr">--all</span> <span class="nt-nobr">src/app</span></code>');
    expect(fr).toContain("10:30\u202f; «\u202fvite\u202f»\u202f!");
    expect(fr).toContain("déve\u00adlop\u00adpe\u00adment");
    expect(fr).toMatch(/<main class="page[^"]* nt-hyphenated"/);
    expect(EXPORT_CSS).toContain(".page.nt-hyphenated :is(p, li, blockquote, dd) { hyphens: manual !important;");
    expect(fr).not.toContain("Par\u00adtie");
    expect(renderPageHtml(page, blocks, emptySources(), t, "en", "", { lang: "fr", hyphenate: true })).toContain('<html lang="fr">');
    // Document en anglais (interface en français) : rien ne change.
    const en = renderPageHtml(page, blocks, emptySources(), t, "fr", "", { lang: "en", hyphenate: true });
    expect(en).toContain('<html lang="en">');
    expect(body(en)).not.toMatch(/[\u00a0\u202f\u00ad]/);
    expect(body(en)).toBe(body(renderPageHtml(page, blocks, emptySources(), t, "en")));
    // Sans coupure des mots : seulement les espaces.
    expect(body(renderPageHtml(page, blocks, emptySources(), t, "fr"))).not.toContain("\u00ad");
  });

  it("garde entier un petit bloc de code, et avec lui le paragraphe qui l'annonce", () => {
    const code = (id: string, lines: number): ExportBlock => ({
      id,
      type: "codeBlock",
      props: { language: "text" },
      content: [{ type: "text", text: Array.from({ length: lines }, (_, i) => `ligne ${i}`).join("\n") + "\n", styles: {} }],
    });
    const para = (id: string, text: string): ExportBlock => ({
      id,
      type: "paragraph",
      props: {},
      content: [{ type: "text", text, styles: {} }],
    });
    const body = renderBlocksHtml(
      [
        para("a", "Pour créer la table, lancez :"),
        code("c1", 3),
        para("b", "Puis la suite :"),
        code("c2", 8),
        para("c", "Et enfin :"),
        code("c3", 9),
        para("d", "Ce paragraphe finit par deux-points mais ne précède pas de code :"),
        para("e", "Fin."),
      ],
      emptySources(),
      t,
    );
    expect(body.match(/<pre class="[^"]*"/g)).toEqual(['<pre class="code nt-keep"', '<pre class="code nt-keep"', '<pre class="code"']);
    expect(body.match(/<p class="lead">[^<]*/g)).toEqual([
      '<p class="lead">Pour créer la table, lancez :',
      '<p class="lead">Puis la suite :',
      '<p class="lead">Et enfin :',
    ]);
    expect(EXPORT_CSS).toMatch(/pre\.code\.nt-keep \{ break-inside: avoid/);
    expect(EXPORT_CSS).toMatch(/pre\.code \{ orphans: 3; widows: 3; \}/);
  });

  it("liste les images légendées dans la table des figures, avec ancres et pages", () => {
    const PNG_URL = "data:image/png;base64,AAAA";
    const blocks: ExportBlock[] = [
      { id: "lof", type: "figures" },
      { id: "i1", type: "image", props: { url: PNG_URL, caption: "Vue <A>" } },
      { id: "i2", type: "image", props: { url: PNG_URL, caption: "  " } },
      { id: "i3", type: "image", props: { url: "", caption: "Sans image" } },
      { id: "i4", type: "image", props: { url: PNG_URL, caption: "Coupe" } },
    ];
    const body = renderBlocksHtml(blocks, { ...emptySources(), tocPages: { i1: 2 } }, t);
    expect(body).toContain('<nav class="toc lof"');
    expect(body).toContain(
      `<a href="#${anchorId("i1")}" data-figure=""><span class="toc-text">Vue &lt;A&gt;</span><span class="toc-leader"></span><span class="toc-page">2</span></a>`,
    );
    expect(body).toContain(`<a href="#${anchorId("i4")}" data-figure=""><span class="toc-text">Coupe</span></a>`);
    expect(body).not.toContain("Sans image</span>");
    expect(body.match(/data-figure/g)).toHaveLength(2);
    expect(body).toContain(`<figure id="${anchorId("i1")}" class="image">`);
    expect(renderBlocksHtml([{ id: "lof", type: "figures" }], emptySources(), t)).not.toContain("lof");
  });

  it("garde la police et la taille choisies sur un morceau de texte, valeurs vérifiées", () => {
    const body = renderBlocksHtml(
      [
        {
          id: "f",
          type: "paragraph",
          content: [
            text("Serif", { font: "serif", fontSize: "18" }),
            text(" piège", { font: "x;color:red", fontSize: "999" }),
          ],
        },
      ],
      emptySources(),
      t,
    );
    expect(body).toMatch(/<span style="font-family:Lyon-Text[^"]*;font-size:18pt">Serif<\/span>/);
    expect(body).toContain("<p>Serif</span> piège</p>".slice(-10));
    expect(body).not.toContain("999");
    expect(body).not.toContain("color:red");
  });

  it("ignore les blocs vides", () => {
    const body = renderBlocksHtml(
      [
        { id: "a", type: "paragraph", content: [] },
        { id: "b", type: "bulletListItem", content: [text("")] },
        { id: "c", type: "heading", props: { level: 2 }, content: [] },
        { id: "d", type: "image", props: { url: "" } },
        { id: "e", type: "toc" },
        { id: "f", type: "bibliography" },
        { id: "g", type: "sketch", props: { strokes: "[]" } },
        { id: "h", type: "codeBlock", props: { language: "text" }, content: [] },
      ],
      emptySources(),
      t,
    );
    expect(body).toBe("");
  });

  it("pose les dessins sur le coin de leur bloc, même vide ou dans une liste", () => {
    const pen = { id: "s", block: "", tool: "pen" as const, color: "#2f6fdf", width: 2.5, points: [0, 0, 30, 5] };
    const sources = emptySources();
    sources.ink = new Map([
      ["a", [{ ...pen, block: "a" }]],
      ["b", [{ ...pen, block: "b" }]],
      ["p", [{ ...pen, block: "p" }]],
    ]);
    const body = renderBlocksHtml(
      [
        { id: "a", type: "paragraph", content: [] },
        { id: "b", type: "bulletListItem", content: [text("Point")] },
        { id: "p", type: "paragraph", content: [text("Texte")] },
      ],
      sources,
      t,
    );
    expect(body.match(/<div class="ink">/g)).toHaveLength(3);
    expect(body).toContain('<li><div class="ink">');
    expect(body).toMatch(/<div class="ink">.*<\/div><p>Texte<\/p>$/);
    expect(body).toContain('stroke="#2f6fdf"');
  });
});

describe("collectNeeds", () => {
  it("relève fichiers, blocs synchronisés, bases et code à colorer", () => {
    const s = sources();
    const needs = collectNeeds(BLOCKS, s);
    expect([...needs.files].sort()).toEqual([
      "nautila-file:aud",
      "nautila-file:doc",
      "nautila-file:img",
      "nautila-file:pdf",
    ]);
    expect([...needs.synced]).toEqual(["src"]);
    expect([...needs.databases]).toEqual(["base"]);
    expect(needs.code).toEqual([{ language: "javascript", code: "const a = 1 < 2;" }]);
  });

  it("descend dans le contenu des blocs synchronisés connus", () => {
    const s = emptySources();
    s.synced.set("x", [{ id: "i", type: "image", props: { url: "nautila-file:inner" } }]);
    const needs = collectNeeds([{ id: "s", type: "syncedBlock", props: { sourceId: "x" } }], s);
    expect([...needs.files]).toEqual(["nautila-file:inner"]);
  });
});

describe("escapeHtml", () => {
  it("échappe en entités et retire U+FFFC", () => {
    expect(escapeHtml(`<a href="x">&'￼`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  });
});

describe("page de garde et espace vertical", () => {
  it("rend la page de garde centrée (échappée, logo intégré) et l'espace en millimètres", () => {
    const s = emptySources();
    s.files.set("nautila-file:logo", { name: "logo.png", mime: "image/png", data: PNG });
    const blocks: ExportBlock[] = [
      {
        id: "c",
        type: "coverPage",
        props: {
          title: "Rapport <final>",
          subtitle: "",
          authors: "Alice\nBob",
          institution: "Université",
          date: "2026",
          logo: "nautila-file:logo",
          note: "",
        },
      },
      { id: "s", type: "spacer", props: { height: 25 } },
    ];
    expect([...collectNeeds(blocks, emptySources()).files]).toEqual(["nautila-file:logo"]);
    const html = renderBlocksHtml(blocks, s, t);
    expect(html).toContain('<section class="nt-cover">');
    expect(html).toContain(`<img class="nt-cover-logo" src="data:image/png;base64,${PNG}"`);
    expect(html).toContain('<div class="nt-cover-title">Rapport &lt;final&gt;</div>');
    expect(html).toContain('<div class="nt-cover-authors">Alice<br>Bob</div>');
    expect(html).not.toContain("nt-cover-subtitle");
    expect(html).toContain('<div class="nt-space" style="height:25mm"></div>');
  });
});

describe("isLeadIn", () => {
  it("reconnaît un intertitre en gras, à garder avec ce qui le suit", () => {
    expect(isLeadIn([text("Architecture", { bold: true })])).toBe(true);
    expect(isLeadIn([text("Voir ", { bold: true }), { type: "link", href: "#", content: [text("ici", { bold: true })] }])).toBe(true);
    expect(isLeadIn([text("Gras", { bold: true }), text(" puis normal")])).toBe(false);
    expect(isLeadIn([text("Normal")])).toBe(false);
    expect(isLeadIn([text("   ", { bold: true })])).toBe(false);
    expect(isLeadIn([text("x".repeat(81), { bold: true })])).toBe(false);
    expect(isLeadIn([text("Deux\nlignes", { bold: true })])).toBe(false);
    expect(isLeadIn([])).toBe(false);
  });

  it("marque le paragraphe pour l'impression", () => {
    const body = renderBlocksHtml(
      [
        { id: "a", type: "paragraph", content: [text("Comptes", { bold: true })] },
        { id: "b", type: "paragraph", content: [text("Texte")] },
      ],
      emptySources(),
      t,
    );
    expect(body).toContain('<p class="lead">');
    expect(body).toContain("<p>Texte</p>");
  });

  it("ne garde l'intertitre avec la suite que devant un tableau, une liste, du code ou un paragraphe", () => {
    const lead = (next: ExportBlock | null) =>
      renderBlocksHtml(
        [{ id: "a", type: "paragraph", content: [text("Comptes", { bold: true })] }, ...(next ? [next] : [])],
        emptySources(),
        t,
      ).includes('class="lead"');
    expect(lead({ id: "b", type: "bulletListItem", content: [text("Point")] })).toBe(true);
    expect(lead({ id: "b", type: "codeBlock", props: { language: "text" }, content: [text("x")] })).toBe(true);
    expect(lead({ id: "b", type: "heading", props: { level: 2 }, content: [text("Titre")] })).toBe(false);
    expect(lead(null)).toBe(false);
  });
});
