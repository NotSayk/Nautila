/**
 * Rendu imprimé d'une page hors de l'application, pour l'outil MCP `render_page` du serveur : le
 * serveur ouvre `render.html` dans un Chromium sans écran, appelle `nautilaRender` avec la ligne de
 * la page (document Yjs, modifications en attente, style de texte, réglages d'impression), imprime le
 * HTML obtenu en PDF, puis s'en sert pour les numéros de page (`nautilaPdfInfo`) et les images
 * (`nautilaPdfPng`). Le document est produit par le même code que l'export PDF de l'application
 * (renderPageHtml, pageExportCss) : même mise en forme, mêmes polices intégrées.
 *
 * Les fichiers joints sont demandés au serveur un par un (`nautilaFile`, fonction exposée par
 * Playwright) ; la page ne charge rien d'autre (le serveur refuse toute autre requête).
 */
import { BlockNoteEditor } from "@blocknote/core";
import { yDocToBlocks } from "@blocknote/core/yjs";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import * as Y from "yjs";
import { cleanConfig, type StyleConfig } from "../data/styles";
import { BLOCKS_MARK, HTML_MARK } from "../data/importer";
import { applyPatchToBlocks } from "../data/pagePatch";
import { editsToApply, markApplied, readPendingEdits } from "../data/pendingEdits";
import { pageLayout, type PageFont, type PageLayout } from "../data/pages";
import { applyDocStyleChange, docText, readDocStyle, resolveDocStyle } from "../editor/docStyle";
import { inkArray, inkByBlock } from "../editor/ink";
import { knownLanguages, markdownBlocks } from "../editor/markdownBlocks";
import { schema } from "../editor/schema";
import { codeTokens } from "../editor/highlight";
import { effectiveLayout, readSheetSettings, writeDocLayout } from "../editor/sheetSettings";
import { leadingCovers, pageExportCss, pagePrintSettings, type PageLook } from "../export/document";
import {
  anchorId,
  codeKey,
  collectNeeds,
  emptySources,
  renderPageHtml,
  type ExportBlock,
  type ExportFile,
} from "../export/html";
import { cleanPrintSettings } from "../export/printSettings";
import { withPrintLayout } from "../export/printLayout";
import { translate, type Key, type Lang } from "../i18n";
import { fromBase64 } from "../util/base64";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type RenderInput = {
  page: {
    id: string;
    title: string | null;
    icon: string | null;
    layout: string | null;
    font: string | null;
    small_text: number | boolean | null;
    full_width: number | boolean | null;
    cover: string | null;
    tags: string | null;
    share_id: string | null;
  };
  ydoc: string | null;
  importMd: string | null;
  /** Style de texte de l'utilisateur appliqué à la page (sa configuration), s'il y en a un. */
  textStyle: unknown;
  /** Réglages d'impression enregistrés (réglage « print »), s'il y en a. */
  print: unknown;
  /** Titres des pages de l'utilisateur, pour les mentions de page. */
  pages: { id: string; title: string; icon: string | null }[];
  /** Chemin de la page (parents), pour {chemin} dans les en-têtes. */
  path: string;
  lang: Lang;
  /** Second passage : numéros de page de chaque titre (sommaire) et nombre de pages. */
  tocPages?: Record<string, number>;
  lastPage?: number;
};

export type RenderOutput = {
  html: string;
  /** Ancre de chaque titre et figure → identifiant du bloc (numéros du sommaire). */
  anchors: Record<string, string>;
  /** Document en feuilles A4. */
  sheet: boolean;
  coverPages: number;
  firstNumber: number;
  /** Le document affiche des numéros de page à calculer (sommaire, {pages} après une page de garde). */
  numbered: boolean;
};

declare global {
  interface Window {
    nautilaFile?: (url: string) => Promise<ExportFile | null>;
    nautilaRender: (input: RenderInput) => Promise<RenderOutput>;
    nautilaPdfInfo: (pdf: string, anchors: string[]) => Promise<{ pages: number; dests: Record<string, number> }>;
    nautilaPdfPng: (pdf: string, pages: number[], scale: number) => Promise<string[]>;
  }
}

let editor: BlockNoteEditor<any, any, any> | null = null; // eslint-disable-line @typescript-eslint/no-explicit-any
const getEditor = () => (editor ??= BlockNoteEditor.create({ schema }));

function walkBlocks(blocks: ExportBlock[], visit: (b: ExportBlock) => void) {
  for (const b of blocks) {
    visit(b);
    if (b.children) walkBlocks(b.children, visit);
  }
}

/** Contenu de la page tel que l'application l'afficherait, modifications en attente comprises. */
function pageContent(input: RenderInput) {
  const ed = getEditor();
  const doc = new Y.Doc();
  if (input.ydoc) Y.applyUpdate(doc, fromBase64(input.ydoc));
  const pending = readPendingEdits(input.importMd);
  let blocks: ExportBlock[];
  if (input.ydoc) blocks = yDocToBlocks(ed, doc, "doc") as ExportBlock[];
  else {
    // Page jamais ouverte : son contenu de départ (Markdown, HTML ou blocs d'un import).
    const base = pending ? pending.base : input.importMd;
    if (!base) blocks = [];
    else if (base.startsWith(BLOCKS_MARK)) blocks = JSON.parse(base.slice(BLOCKS_MARK.length));
    else if (base.startsWith(HTML_MARK)) blocks = knownLanguages(ed.tryParseHTMLToBlocks(base.slice(HTML_MARK.length)));
    else blocks = markdownBlocks(ed as never, base, doc);
  }
  for (const edit of pending ? editsToApply(doc, pending.edits) : []) {
    if (edit.theme !== undefined || edit.style !== undefined)
      applyDocStyleChange(doc, { theme: edit.theme, style: edit.style });
    if (edit.patch)
      blocks = applyPatchToBlocks(blocks, edit.patch, (md) => markdownBlocks(ed as never, md, doc) as ExportBlock[]);
    else if (edit.mode && edit.markdown !== undefined) {
      const added = markdownBlocks(ed as never, edit.markdown, doc) as ExportBlock[];
      const blank =
        blocks.length === 1 && blocks[0].type === "paragraph" && !(blocks[0].content as unknown[] | undefined)?.length;
      blocks = edit.mode === "replace" || blank ? added : [...blocks, ...added];
    }
    if (edit.layout !== undefined) writeDocLayout(doc, edit.layout);
    markApplied(doc, edit.id);
  }
  return { doc, blocks };
}

/**
 * Contenu du dernier rendu : le second passage (numéros de page) reprend les mêmes blocs, dont les
 * identifiants sont tirés au hasard quand ils viennent du Markdown.
 */
let last: { key: string; content: ReturnType<typeof pageContent> } | null = null;

window.nautilaRender = async (input) => {
  const key = `${input.ydoc ?? ""}\n${input.importMd ?? ""}`;
  if (last?.key !== key) last = { key, content: pageContent(input) };
  const { doc, blocks } = last.content;
  const t = (key: Key) => translate(input.lang, key);
  const sheetSettings = readSheetSettings(doc);
  const layout: PageLayout | null =
    effectiveLayout(input.page.layout, !!input.page.share_id, sheetSettings) ?? pageLayout(input.page.layout);
  const textStyle: StyleConfig | null = input.textStyle ? cleanConfig(input.textStyle) : null;
  const look: PageLook = { textStyle, docStyle: readDocStyle(doc), sheet: layout ? sheetSettings : null, layout };

  // Ce que l'export intégrerait : fichiers joints (demandés au serveur), code coloré, dessins.
  const sources = emptySources();
  for (const p of input.pages) sources.pages.set(p.id, { title: p.title, icon: p.icon });
  const needs = collectNeeds(blocks, sources);
  const urls = new Set(needs.files);
  if (input.page.cover && !input.page.cover.startsWith("color:")) urls.add(input.page.cover);
  for (const url of urls) {
    const file = await window.nautilaFile?.(url).catch(() => null);
    if (file) sources.files.set(url, file);
  }
  for (const { language, code } of needs.code) {
    const tokens = await codeTokens(code, language).catch(() => null);
    if (tokens) sources.code.set(codeKey(language, code), tokens);
  }
  sources.ink = inkByBlock(inkArray(doc).toArray());
  if (input.tocPages) sources.tocPages = input.tocPages;

  const chosen = pagePrintSettings(cleanPrintSettings(input.print), look);
  const coverPages = layout ? leadingCovers(blocks) : 0;
  const firstNumber = layout ? sheetSettings.firstNumber : 1;
  const ctx = {
    title: input.page.title?.trim() || t("untitled"),
    path: input.path,
    date: new Intl.DateTimeFormat(input.lang, { day: "numeric", month: "long", year: "numeric" }).format(Date.now()),
  };
  const text = docText(look.docStyle, input.lang);
  const css = await pageExportCss(chosen, look, ctx, {
    firstNumber,
    coverPages,
    lastPage: coverPages ? input.lastPage : undefined,
    lang: text.lang,
  });
  let tags: string[] = [];
  try {
    const parsed = input.page.tags ? JSON.parse(input.page.tags) : [];
    if (Array.isArray(parsed)) tags = parsed.filter((x) => typeof x === "string");
  } catch {
    /* étiquettes illisibles : aucune */
  }
  const meta = {
    title: input.page.title ?? "",
    icon: input.page.icon,
    tags,
    font: (input.page.font ?? "sans") as PageFont,
    small: !!input.page.small_text,
    wide: !!input.page.full_width,
    cover: input.page.cover,
  };
  // Titres "auto", images ajustées ou flottantes : décidés d'après les mesures du document (printLayout.ts).
  const html = await withPrintLayout(renderPageHtml(meta, blocks, sources, t, input.lang, css, text), chosen, {
    autoH1: resolveDocStyle(look.docStyle).headings?.h1?.pageBreakBefore === "auto",
  });

  const anchors: Record<string, string> = {};
  let toc = false;
  walkBlocks(blocks, (b) => {
    if (b.type === "toc" || b.type === "figures") toc = true;
    if (b.type === "heading" || b.type === "image") anchors[anchorId(b.id)] = b.id;
  });
  const bands = [chosen.header, chosen.footer].flatMap((band) => [band.left, band.center, band.right]).join(" ");
  return {
    html,
    anchors,
    sheet: !!layout,
    coverPages,
    firstNumber,
    numbered: !!layout && (toc || (coverPages > 0 && bands.includes("{pages}"))),
  };
};

const loadPdf = (pdf: string) => pdfjs.getDocument({ data: fromBase64(pdf) }).promise;

/** Nombre de pages d'un PDF imprimé par Chromium, et page (à partir de 0) de chacune des ancres données. */
window.nautilaPdfInfo = async (pdf, anchors) => {
  const doc = await loadPdf(pdf);
  const dests: Record<string, number> = {};
  for (const name of anchors) {
    try {
      const dest = await doc.getDestination(name);
      if (dest?.[0]) dests[name] = await doc.getPageIndex(dest[0]);
    } catch {
      /* ancre sans destination (pas de lien vers elle) */
    }
  }
  const pages = doc.numPages;
  await doc.cleanup();
  return { pages, dests };
};

/** Pages d'un PDF (numéros à partir de 1) en images PNG (base64). */
window.nautilaPdfPng = async (pdf, pages, scale) => {
  const doc = await loadPdf(pdf);
  const out: string[] = [];
  for (const n of pages) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: context, viewport }).promise;
    out.push(canvas.toDataURL("image/png").slice("data:image/png;base64,".length));
    page.cleanup();
  }
  await doc.cleanup();
  return out;
};

document.documentElement.dataset.ready = "1";
