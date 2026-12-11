import {
  Eye,
  ALargeSmall,
  BookmarkPlus,
  CodeXml,
  History,
  Printer,
  Palette,
  Copy,
  CornerUpRight,
  Download,
  FileText,
  ImagePlus,
  Lock,
  MoreHorizontal,
  MoveHorizontal,
  Paintbrush,
  SmilePlus,
  Star,
  Table2,
  Trash2,
  MessageSquare,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  RotateCw,
  Rows2,
  Columns2,
  Type,
  PenLine,
  Users,
  Heading,
  BookOpen,
  Hash,
  RotateCcw,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type * as Y from "yjs";
import { InkLayer } from "../editor/InkLayer";
import { inkArray, inkByBlock } from "../editor/ink";
import type { TextSpacer } from "../editor/pageFlow";
import { effectiveLayout, useSheetSettings, writeDocLayout, writeSheetSettings } from "../editor/sheetSettings";
import { download } from "../data/backup";
import { saveFile } from "../data/files";
import { BLOCKS_MARK, HTML_MARK } from "../data/importer";
import { pendingEdits, readPendingEdits } from "../data/pendingEdits";
import {
  deleteTemplate,
  listTemplates,
  pendingBlocks,
  pendingHtml,
  pendingMarkdown,
  saveTemplate,
  type CustomTemplate,
} from "../data/templates";
import { snapshot } from "../data/versions";
import {
  backlinks,
  duplicatePage,
  getPageDoc,
  pageLayout,
  pageTags,
  replacePageDoc,
  updatePageMeta,
  type PageFont,
  type PageMeta,
  type PagePatch,
} from "../data/pages";
import { PageEditor, type PageEditorHandle } from "../editor/PageEditor";
import { template, type TemplateId } from "../editor/templates";
import { useT, type Key } from "../i18n";
import { useStore } from "../store";
import { renderPageHtml, type ExportBlock } from "../export/html";
import { markdownBlocks } from "../export/markdown";
import { prepareExport } from "../export/prepare";
import { printHtml } from "../export/print";
import { withPrintLayout } from "../export/printLayout";
import { Cover, IconButton, Menu, PageIcon, Popover, relativeTime, SectionTitle, TopBar } from "./common";
import { notify } from "./dialogs";
import { DatabaseView, RowProperties } from "./database/DatabaseView";
import { IconPicker } from "./IconPicker";
import { createStyle, pageStyle, styleBands, styleCss, styleScope, updateStyle } from "../data/styles";
import { cachedPrintSettings, loadPrintSettings, type BandContext, type PrintSettings } from "../export/printSettings";
import { ROTATE_SHEET_EVENT, SheetStage, storeColumns, storedColumns } from "./Sheet";
import { darkCss } from "../util/darkColors";
import { docStyleBands, docStyleCss, docText, isDefaultDocStyle, resolveDocStyle, useDocStyle } from "../editor/docStyle";
import {
  leadingCovers,
  pageExportCss,
  pagePrintSettings,
  sheetFontSize,
  sheetMargins,
  type PageLook,
} from "../export/document";
import { PrintDialog } from "./PrintDialog";
import { DocStyleDialog } from "./DocStyleDialog";
import { moveToTrash } from "./actions";
import { HistoryDialog } from "./HistoryDialog";
import { ShareDialog } from "./ShareDialog";
import { knownRole, type ShareRole } from "../sync/share";

const COVER_COLORS = [
  "#ebeced",
  "#e9e5e3",
  "#faebdd",
  "#fbf3db",
  "#ddedea",
  "#ddebf1",
  "#eae4f2",
  "#f4dfeb",
  "#fbe4e4",
  "#37352f",
];
const FONTS: [PageFont, Key][] = [
  ["sans", "fontSans"],
  ["serif", "fontSerif"],
  ["mono", "fontMono"],
];

const TEMPLATES: [TemplateId, Key][] = [
  ["lecture", "tplLecture"],
  ["cornell", "tplCornell"],
  ["revision", "tplRevision"],
  ["lab", "tplLab"],
];

/** Feuilles A4 autour du titre et du contenu, ou rien de plus pour une page libre. */
function SheetFrame({
  sheet,
  overlay,
  children,
}: {
  sheet: Omit<React.ComponentProps<typeof SheetStage>, "children" | "overlay"> | null;
  /** Calque posé sur le contenu (dessins). */
  overlay?: React.ReactNode;
  children: React.ReactNode;
}) {
  return sheet ? (
    <SheetStage {...sheet} overlay={overlay}>
      {children}
    </SheetStage>
  ) : (
    <div className="relative">
      {children}
      {overlay}
    </div>
  );
}

function PageList({ title, pages }: { title: string; pages: PageMeta[] }) {
  const t = useT();
  const navigate = useStore((s) => s.navigate);
  if (pages.length === 0) return null;
  return (
    <section className="mt-10 px-(--page-pad)">
      <SectionTitle>{title}</SectionTitle>
      <div className="-mx-1.5">
        {pages.map((p) => (
          <button
            key={p.id}
            onClick={() => navigate({ view: "page", id: p.id })}
            className="flex h-8 w-full items-center gap-2 rounded-md px-1.5 text-left text-[15px] hover:bg-hover"
          >
            <PageIcon page={p} />
            <span className="truncate font-medium underline decoration-line underline-offset-4">
              {p.title || t("untitled")}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

/**
 * Titre de la page : passe à la ligne et grandit avec le texte (jamais coupé ni à faire défiler). Un
 * titre reste sur un seul paragraphe : Entrée passe au contenu, un retour à la ligne collé devient un
 * espace.
 */
function TitleField(props: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    // Largeur changée (fenêtre, zoom des feuilles, police chargée) : nouvelle hauteur.
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    observer.observe(el);
    void document.fonts?.ready.then(fit);
    return () => observer.disconnect();
  }, [props.value]);
  return <textarea ref={ref} rows={1} {...props} />;
}

export function PageView({ id }: { id: string }) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const pages = useStore((s) => s.pages);
  const styles = useStore((s) => s.styles);
  const defaultStyle = styles.find((s) => s.is_default);
  const navigate = useStore((s) => s.navigate);
  const refreshPages = useStore((s) => s.refreshPages);
  const page = pages.find((p) => p.id === id);

  const [doc, setDoc] = useState<{ ydoc: string | null; rev: number } | undefined>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [columns, setColumns] = useState(storedColumns);
  const [printSettings, setPrintSettings] = useState(cachedPrintSettings);
  const [printOpen, setPrintOpen] = useState(false);
  const [docStyleOpen, setDocStyleOpen] = useState(false);
  // Ctrl+P (⌘P) ouvre la fenêtre d'impression de Nautila au lieu de celle du navigateur, qui
  // imprimerait l'interface de l'application.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "p") return;
      e.preventDefault();
      e.stopPropagation();
      setPrintOpen(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const iconRef = useRef<HTMLButtonElement>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  /** Document Yjs de l'éditeur (dessins) et mode dessin. */
  // (Avec la page à laquelle il appartient : au changement de page, l'ancien document reste un instant.)
  const [ydocOf, setYdocOf] = useState<{ doc: Y.Doc; page: string } | null>(null);
  const ydoc = ydocOf?.page === id ? ydocOf.doc : null;
  const idRef = useRef(id);
  idRef.current = id;
  const setYdoc = useCallback((doc: Y.Doc | null) => setYdocOf(doc && { doc, page: idRef.current }), []);
  const [drawing, setDrawing] = useState(false);
  const stopDrawing = useCallback(() => setDrawing(false), []);
  /** Réglages de la page en feuilles A4 (titre affiché, marges, page de garde, numérotation). */
  const sheetSettings = useSheetSettings(ydoc);
  /** Style du document (thème, polices, en-tête…), gardé dans son document. */
  const docStyle = useDocStyle(ydoc);
  const setSheetSpacers = useCallback((spacers: TextSpacer[]) => editor.current?.setSheetSpacers(spacers), []);
  const [numberPicker, setNumberPicker] = useState<DOMRect | null>(null);
  useEffect(() => setDrawing(false), [id]);
  const [commentCount, setCommentCount] = useState(0);
  const [newTag, setNewTag] = useState("");
  const [share, setShare] = useState<{ online: boolean; peers: number; role: ShareRole }>(() => ({
    online: false,
    peers: 0,
    role: knownRole(page?.share_id),
  }));
  /** Page partagée que ce compte ne peut que lire (ou dont il a été retiré). */
  const readOnly = !!page?.share_id && (share.role === "view" || share.role === "none");
  const [custom, setCustom] = useState<CustomTemplate[]>([]);
  const [pristine, setPristine] = useState(false);
  const [title, setTitle] = useState(page?.title ?? "");
  const [picker, setPicker] = useState<DOMRect | null>(null);
  const [coverPicker, setCoverPicker] = useState<DOMRect | null>(null);
  const [stats, setStats] = useState({ words: 0, chars: 0 });
  const coverInput = useRef<HTMLInputElement>(null);
  const [mentions, setMentions] = useState<PageMeta[]>([]);
  const editor = useRef<PageEditorHandle>(null);
  /** Numéro de feuille de chaque titre, tel qu'affiché (feuilles A4). */
  const headingPages = useRef<Record<string, number>>({});
  /** Feuilles affichées et pages de garde du début (numérotation du PDF). */
  const sheetInfo = useRef<{ count: number; covers: number } | null>(null);
  const isDatabase = page?.kind === "database";
  const parent = pages.find((p) => p.id === page?.parent_id);

  useEffect(() => {
    let live = true;
    getPageDoc(id).then(({ ydoc, markdown: stored }) => {
      if (!live) return;
      // Modifications demandées par un connecteur IA : appliquées par l'éditeur, après le contenu de base.
      const pending = readPendingEdits(stored);
      if (pending) pendingEdits.set(id, pending.edits);
      else pendingEdits.delete(id);
      const markdown = pending ? pending.base : stored;
      // Page créée hors de l'application (connecteur IA) : son Markdown est mis en forme à l'ouverture.
      if (ydoc === null && markdown?.startsWith(BLOCKS_MARK)) {
        try {
          pendingBlocks.set(id, JSON.parse(markdown.slice(BLOCKS_MARK.length)));
        } catch {
          /* contenu illisible : la page s'ouvre vide */
        }
      } else if (ydoc === null && markdown?.startsWith(HTML_MARK))
        pendingHtml.set(id, markdown.slice(HTML_MARK.length));
      else if (ydoc === null && markdown) pendingMarkdown.set(id, markdown);
      setDoc({ ydoc, rev: 0 });
      if (ydoc === null) void listTemplates().then((list) => live && setCustom(list));
      setPristine(ydoc === null && !markdown && !pending?.edits.length);
    });
    backlinks(id).then((rows) => live && setMentions(rows));
    return () => {
      live = false;
    };
  }, [id]);

  // Feuille A4 : marges, en-tête et pied de page sont ceux de l'impression (réglages synchronisés).
  // Page partagée : le format voyage dans le document (voir sheetSettings.ts).
  const layout = page?.kind === "database" ? null : effectiveLayout(page?.layout, !!page?.share_id, sheetSettings);
  const localLayout = pageLayout(page?.layout);
  const canWrite = !!page && !page.locked && !readOnly;
  useEffect(() => {
    if (!ydoc || !page || page.kind === "database") return;
    if (page.share_id && sheetSettings.layout !== undefined && sheetSettings.layout !== localLayout)
      // Format choisi par un autre participant : repris sur cet appareil (liste des pages, impression…).
      void updatePageMeta(page.id, { layout: sheetSettings.layout }).then(refreshPages);
    else if (sheetSettings.layout === undefined && localLayout && canWrite)
      // Feuille A4 réglée avant que le format ne soit gardé dans le document : il y est ajouté.
      writeDocLayout(ydoc, localLayout);
  }, [ydoc, page, sheetSettings.layout, localLayout, canWrite, refreshPages]);
  useEffect(() => {
    if (!layout || printOpen) return;
    let live = true;
    loadPrintSettings().then((settings) => live && setPrintSettings(settings), () => undefined);
    return () => {
      live = false;
    };
  }, [layout, printOpen]);

  // Le titre s'enregistre quand on quitte le champ ; changer d'onglet au clavier ferme la page
  // sans le quitter, d'où cet enregistrement à la fermeture.
  const pendingTitle = useRef<string | null>(null);
  pendingTitle.current = page && title !== page.title ? title : null;
  useEffect(
    () => () => {
      if (pendingTitle.current !== null)
        void updatePageMeta(id, { title: pendingTitle.current }).then(() => useStore.getState().refreshPages());
    },
    [id],
  );
  if (!page)
    return (
      <>
        <TopBar />
        <p className="px-(--page-pad) py-10 text-muted">{t("pageMissing")}</p>
      </>
    );

  const saveMeta = async (patch: PagePatch) => {
    if (patch.layout !== undefined && ydoc && canWrite) writeDocLayout(ydoc, pageLayout(patch.layout));
    await updatePageMeta(id, patch);
    await refreshPages();
  };
  const sheet = layout;
  const tags = pageTags(page);
  const textStyle = pageStyle(page.style_id, styles);
  const look: PageLook = {
    textStyle: textStyle?.config ?? null,
    docStyle,
    sheet: sheet ? sheetSettings : null,
    layout: sheet,
  };
  const ownStyle = !isDefaultDocStyle(docStyle);
  const hasIcon = !!(page.icon || page.icon_glyph || page.icon_color);
  /**
   * Légende sur chaque image qui n'en a pas, et numérotation « Figure N : » dans le style de la page
   * (activée dans son style, ou un style « Légendes numérotées » si la page n'en a pas).
   */
  const addCaptions = async () => {
    const n = editor.current?.addCaptions(t("captionPlaceholder")) ?? 0;
    if (!textStyle?.config.figures) {
      const figures = { label: t("figDefault") };
      if (textStyle) await updateStyle(textStyle.id, { config: { ...textStyle.config, figures } });
      else {
        const name = t("figuresStyleName");
        const existing = styles.find((s) => s.name === name && s.config.figures);
        await saveMeta({ style_id: existing?.id ?? (await createStyle(name, { figures })) });
      }
      await refreshPages();
    }
    notify(n ? t("captionsAdded").replace("{n}", String(n)) : t("captionsNone"));
  };
  const saveTags = (next: string[]) => saveMeta({ tags: next.length ? JSON.stringify(next) : null });

  const trail: PageMeta[] = [];
  for (let p: PageMeta | undefined = page; p; p = pages.find((x) => x.id === p!.parent_id)) trail.unshift(p);

  // Remplace le contenu de la page ; l'état courant est d'abord gardé dans l'historique.
  const applyDoc = async (ydoc: string, body: string) => {
    const current = editor.current;
    if (current) await snapshot(id, current.docState(), current.bodyText(), true);
    await replacePageDoc(id, ydoc, body);
    setPristine(false);
    setDoc((d) => ({ ydoc, rev: (d?.rev ?? 0) + 1 }));
  };

  const fileName = (ext: string) => `${(title || t("untitled")).replace(/[\\/:*?"<>|]/g, "-")}.${ext}`;
  const exportFailed = () => useStore.setState({ toast: { message: t("exportFailed") } });

  /** Variables des en-têtes et pieds de page imprimés. */
  const bandContext = (): BandContext => ({
    title: title || t("untitled"),
    path: trail
      .slice(0, -1)
      .map((p) => p.title || t("untitled"))
      .join(" › "),
    date: new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", year: "numeric" }).format(Date.now()),
  });

  /**
   * Page en document HTML autonome (fichiers intégrés, styles compris). Avec des réglages d'impression,
   * le document porte aussi le format du papier, les marges, l'en-tête et le pied de page.
   */
  const standaloneHtml = async (print?: PrintSettings) => {
    const current = editor.current;
    if (!current) throw new Error("editor not ready");
    const blocks = current.blocks() as ExportBlock[];
    const sources = await prepareExport(blocks, {
      pages,
      cover: page.cover,
      readDoc: (ydoc) => current.readDoc(ydoc) as ExportBlock[],
    });
    if (ydoc) sources.ink = inkByBlock(inkArray(ydoc).toArray());
    // Feuilles A4 : le PDF a la même mise en page, le sommaire reprend les numéros des feuilles.
    if (sheet) sources.tocPages = headingPages.current;
    const meta = {
      title,
      icon: page.icon,
      // Icône dessinée : reprise telle qu'affichée en haut de la page.
      iconSvg: page.icon ? null : (iconRef.current?.querySelector("svg")?.outerHTML ?? null),
      tags,
      font: page.font,
      small: !!page.small_text,
      wide: !!page.full_width,
      cover: page.cover,
    };
    // Pages de garde : non comptées ; {pages} devient alors le nombre de pages numérotées des feuilles.
    const coverPages = sheet ? leadingCovers(blocks) : 0;
    const info = sheetInfo.current;
    const text = docText(docStyle, lang);
    const css = await pageExportCss(print, look, bandContext(), {
      firstNumber: sheet ? sheetSettings.firstNumber : 1,
      coverPages,
      lastPage: coverPages && info ? info.count - info.covers : undefined,
      lang: text.lang,
    });
    return renderPageHtml(meta, blocks, sources, t, lang, css, text);
  };

  const exportHtml = async () => {
    try {
      download(fileName("html"), await standaloneHtml(), "text/html");
    } catch {
      exportFailed();
    }
  };

  // Le PDF est le même document que l'export HTML, imprimé sans l'interface de l'application.
  const exportPdf = async (chosen: PrintSettings) => {
    // Feuille A4 : marges, page de garde et titre sont ceux de la page, comme à l'écran.
    const settings: PrintSettings = pagePrintSettings(chosen, look);
    let html: string;
    try {
      html = await standaloneHtml(settings);
    } catch {
      window.print();
      return;
    }
    // Titres "auto", images ajustées ou flottantes : décidés d'après les mesures du document.
    html = await withPrintLayout(html, settings, {
      autoH1: resolveDocStyle(look.docStyle).headings?.h1?.pageBreakBefore === "auto",
    });
    // Le titre devient le nom proposé pour le fichier PDF.
    await printHtml(html, title || t("untitled"));
  };

  const exportMarkdown = async () => {
    const current = editor.current;
    let body = "";
    try {
      if (current) {
        const blocks = current.blocks() as ExportBlock[];
        const sources = await prepareExport(blocks, {
          pages,
          cover: null,
          readDoc: (ydoc) => current.readDoc(ydoc) as ExportBlock[],
          embed: false,
        });
        const prepared = markdownBlocks(blocks, sources, t);
        body = prepared.restore(current.toMarkdown(prepared.blocks));
      }
    } catch {
      exportFailed();
      return;
    }
    download(fileName("md"), `# ${title || t("untitled")}\n\n${body}`, "text/markdown");
  };

  /** Icône, titre et étiquettes : sur la première feuille, ou au-dessus des feuilles s'ils n'y sont pas. */
  const head = (
        <div className={`group px-(--page-pad) ${sheet ? (sheetSettings.showTitle ? "pt-1" : "mx-auto max-w-[760px] pb-2 pt-4") : page.cover ? (hasIcon ? "" : "pt-6") : "pt-16"}`}>
          {hasIcon && (
            <button
              ref={iconRef}
              aria-label={t("addIcon")}
              disabled={!!page.locked}
              onClick={(e) => setPicker(e.currentTarget.getBoundingClientRect())}
              title={page.locked ? undefined : t("changeIcon")}
              className={`group/icon relative -ml-1 mb-1 grid size-[72px] place-items-center rounded-md text-[60px] leading-none enabled:hover:bg-hover ${
                page.cover ? "-mt-9" : ""
              }`}
            >
              {page.icon || <PageIcon page={page} size={60} />}
              {!page.locked && (
                <span
                  aria-hidden
                  className="no-print pointer-events-none absolute inset-0 grid place-items-center rounded-md bg-bg/55 text-muted opacity-0 transition-opacity group-hover/icon:opacity-100 group-focus-visible/icon:opacity-100"
                >
                  <Plus size={30} strokeWidth={1.75} />
                </span>
              )}
            </button>
          )}
          {!page.locked && (!hasIcon || !page.cover) && (
            <div className="no-print -ml-1.5 mb-1 flex h-7 gap-1 text-faint opacity-0 focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100">
              {!hasIcon && (
                <button
                  onClick={(e) => setPicker(e.currentTarget.getBoundingClientRect())}
                  className="flex items-center gap-1.5 rounded px-1.5 hover:bg-hover"
                >
                  <SmilePlus size={16} />
                  {t("addIcon")}
                </button>
              )}
              {!page.cover && (
                <button
                  onClick={(e) => setCoverPicker(e.currentTarget.getBoundingClientRect())}
                  className="flex items-center gap-1.5 rounded px-1.5 hover:bg-hover"
                >
                  <ImagePlus size={16} />
                  {t("addCover")}
                </button>
              )}
            </div>
          )}
          {picker && (
            <IconPicker
              anchor={picker}
              page={page}
              onClose={() => setPicker(null)}
              onChange={(patch) => void saveMeta(patch)}
            />
          )}

          {(page.kind === "semester" || page.kind === "course") && (
            <p className="mb-1 text-xs font-medium text-muted">{t(page.kind === "semester" ? "semester" : "course")}</p>
          )}
          <TitleField
            value={title}
            autoFocus={!page.title}
            readOnly={!!page.locked}
            placeholder={t("untitled")}
            onChange={(e) => setTitle(e.target.value.replace(/\s*[\r\n]+\s*/g, " "))}
            onBlur={() => title !== page.title && saveMeta({ title })}
            onKeyDown={(e) => {
              // Entrée ou flèche bas : on passe du titre au contenu, comme dans un document.
              if (e.key !== "Enter" && e.key !== "ArrowDown") return;
              e.preventDefault();
              e.currentTarget.blur();
              editor.current?.focus();
            }}
            className="page-title block w-full resize-none overflow-hidden bg-transparent text-[40px] font-bold leading-[1.2] placeholder:text-faint"
          />
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {tags.map((tag) => (
              <span key={tag} className="tag tag-gray flex items-center gap-1">
                <button
                  title={t("search")}
                  onClick={() => useStore.setState({ searchOpen: true, searchSeed: `#${tag}` })}
                  className="hover:underline"
                >
                  #{tag}
                </button>
                {!page.locked && (
                  <button
                    aria-label={`${t("delete")} ${tag}`}
                    onClick={() => saveTags(tags.filter((x) => x !== tag))}
                    className="no-print opacity-60 hover:opacity-100"
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
            {!page.locked && (
              <input
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                onKeyDown={(e) => {
                  const tag = newTag.trim().replace(/^#/, "");
                  if (e.key !== "Enter" || !tag) return;
                  setNewTag("");
                  if (!tags.includes(tag)) void saveTags([...tags, tag]);
                }}
                placeholder={tags.length ? "+" : `+ ${t("addTag")}`}
                aria-label={t("addTag")}
                className={`no-print h-6 rounded bg-transparent px-1 text-[13px] placeholder:text-faint hover:bg-hover focus:bg-hover ${
                  tags.length ? "w-24" : "w-44 opacity-0 focus:opacity-100 group-hover:opacity-100 max-md:opacity-100"
                }`}
              />
            )}
          </div>
          {parent?.kind === "database" && <RowProperties page={page} databaseId={parent.id} />}
        </div>
  );

  // Feuilles de style de l'éditeur ; en thème sombre, les couleurs choisies pour le papier (texte noir…)
  // sont adaptées pour rester lisibles, sauf sur un papier coloré qui garde ses vraies couleurs.
  const editorCss = (() => {
    const parts: string[] = [];
    const coloredPaper = !!textStyle?.config.paper?.color;
    if (textStyle) {
      const scope = `.${styleScope(textStyle.id)}`;
      const css = styleCss(textStyle.config, scope);
      parts.push(css);
      if (!coloredPaper) parts.push(darkCss(css, scope));
    }
    if (ownStyle) {
      const css = docStyleCss(docStyle, "editor", ".nt-ds.nt-ds");
      parts.push(css);
      if (!coloredPaper) parts.push(darkCss(css, ".nt-ds.nt-ds"));
    }
    return parts.filter(Boolean).join("\n");
  })();

  return (
    <>
      <TopBar
        right={
          <>
            {!!page.locked && (
              <span className="mr-1 flex items-center gap-1 text-muted">
                <Lock size={14} />
                {t("locked")}
              </span>
            )}
            {readOnly && (
              <span className="mr-1 flex items-center gap-1 text-muted">
                <Eye size={14} />
                {t(share.role === "none" ? "shareRemoved" : "readOnly")}
              </span>
            )}
            {!isDatabase && (
              <button
                onClick={() => setCommentsOpen((open) => !open)}
                aria-label={t("comments")}
                title={t("comments")}
                className={`flex h-7 items-center gap-1 rounded-md px-1.5 hover:bg-hover ${commentsOpen ? "bg-hover text-ink" : "text-muted"}`}
              >
                <MessageSquare size={16} strokeWidth={1.75} />
                {commentCount > 0 && <span className="text-xs tabular-nums">{commentCount}</span>}
              </button>
            )}
            {!isDatabase && (
              <button
                onClick={() => setShareOpen(true)}
                className={`mr-1 flex h-7 items-center gap-1.5 rounded-md px-2 hover:bg-hover ${
                  page.share_id ? (share.online ? "text-accent-text" : "text-muted") : "text-muted"
                }`}
              >
                <Users size={16} strokeWidth={1.75} />
                <span className="max-sm:hidden">
                  {page.share_id ? (share.peers > 1 ? `${t("shared")} · ${share.peers}` : t("shared")) : t("share")}
                </span>
              </button>
            )}
            <span className="mr-1 hidden text-faint sm:block">
              {t("edited")} {relativeTime(page.updated_at, lang)}
            </span>
            {!isDatabase && !page.locked && !readOnly && (
              <IconButton
                label={t("draw")}
                aria-pressed={drawing}
                onClick={() => setDrawing((d) => !d)}
                className={drawing ? "bg-hover text-fg" : ""}
              >
                <PenLine size={18} strokeWidth={1.75} />
              </IconButton>
            )}
            <IconButton
              label={page.favorite ? t("removeFavorite") : t("addFavorite")}
              onClick={() => saveMeta({ favorite: !page.favorite })}
            >
              <Star size={18} strokeWidth={1.75} className={page.favorite ? "fill-[#f6c050] text-[#f6c050]" : ""} />
            </IconButton>
            <span onPointerDown={() => setStats(editor.current?.textStats() ?? { words: 0, chars: 0 })}>
              <Menu
                label={t("more")}
                align="right"
                className="grid size-7 place-items-center rounded-md text-muted hover:bg-hover"
                trigger={<MoreHorizontal size={18} strokeWidth={1.75} />}
                items={[
                  {
                    icon: <Type size={16} />,
                    label: t("stFont"),
                    value: t(page.font === "serif" ? "fontSerifShort" : page.font === "mono" ? "fontMonoShort" : "fontSansShort"),
                    items: [
                      ...FONTS.map(([font, key]) => ({
                        icon: <Type size={16} />,
                        label: t(key),
                        checked: page.font === font,
                        onClick: () => saveMeta({ font }),
                      })),
                    ],
                  },
                  {
                    icon: <Paintbrush size={16} />,
                    label: t("textStyle"),
                    value: page.style_id === "none" ? t("styleNone") : (textStyle?.name ?? ""),
                    items: [
                      {
                        icon: <Paintbrush size={16} />,
                        label: defaultStyle ? `${t("styleDefault")} (${defaultStyle.name})` : t("styleDefault"),
                        // Aucun style choisi, ou un style supprimé depuis : c'est le style par défaut qui s'applique.
                        checked: page.style_id !== "none" && !styles.some((s) => s.id === page.style_id),
                        onClick: () => saveMeta({ style_id: null }),
                      },
                      {
                        icon: <Paintbrush size={16} />,
                        label: t("styleNone"),
                        checked: page.style_id === "none",
                        onClick: () => saveMeta({ style_id: "none" }),
                      },
                      ...styles.map((s) => ({
                        icon: <Paintbrush size={16} />,
                        label: s.name,
                        checked: page.style_id === s.id,
                        onClick: () => saveMeta({ style_id: s.id }),
                      })),
                      "separator" as const,
                      {
                        icon: <Paintbrush size={16} />,
                        label: t("manageStyles"),
                        onClick: () => useStore.setState({ stylesOpen: textStyle?.id ?? true }),
                      },
                    ],
                  },
                  ...(isDatabase
                    ? []
                    : [
                        {
                          icon:
                            sheet === "a4-landscape" ? (
                              <RectangleHorizontal size={16} />
                            ) : sheet ? (
                              <RectangleVertical size={16} />
                            ) : (
                              <FileText size={16} />
                            ),
                          label: t("pageLayout"),
                          value: t(
                            sheet === "a4-landscape" ? "sheetLandscape" : sheet ? "sheetPortrait" : "newFreePage",
                          ),
                          items: [
                            {
                              icon: <FileText size={16} />,
                              label: t("newFreePage"),
                              checked: !sheet,
                              onClick: () => saveMeta({ layout: null }),
                            },
                            {
                              icon: <RectangleVertical size={16} />,
                              label: t("sheetAllPortrait"),
                              checked: sheet === "a4",
                              onClick: () => saveMeta({ layout: "a4" }),
                            },
                            {
                              icon: <RectangleHorizontal size={16} />,
                              label: t("sheetAllLandscape"),
                              checked: sheet === "a4-landscape",
                              onClick: () => saveMeta({ layout: "a4-landscape" }),
                            },
                            ...(sheet
                              ? [
                                  {
                                    icon: <RotateCw size={16} />,
                                    label: t("sheetRotateCurrent"),
                                    onClick: () => window.dispatchEvent(new Event(ROTATE_SHEET_EVENT)),
                                  },
                                  {
                                    icon: <Rows2 size={16} />,
                                    label: t("sheetOneColumn"),
                                    checked: columns === 1,
                                    onClick: () => {
                                      storeColumns(1);
                                      setColumns(1);
                                    },
                                  },
                                  {
                                    icon: <Columns2 size={16} />,
                                    label: t("sheetTwoColumns"),
                                    checked: columns === 2,
                                    onClick: () => {
                                      storeColumns(2);
                                      setColumns(2);
                                    },
                                  },
                                  "separator" as const,
                                  {
                                    icon: <Heading size={16} />,
                                    label: t("sheetShowTitle"),
                                    checked: sheetSettings.showTitle,
                                    onClick: () =>
                                      ydoc && writeSheetSettings(ydoc, { showTitle: !sheetSettings.showTitle }),
                                  },
                                  {
                                    icon: <BookOpen size={16} />,
                                    label: t("sheetCover"),
                                    checked: sheetSettings.cover,
                                    onClick: () => ydoc && writeSheetSettings(ydoc, { cover: !sheetSettings.cover }),
                                  },
                                  {
                                    icon: <Hash size={16} />,
                                    label: `${t("sheetFirstNumber")} : ${sheetSettings.firstNumber}`,
                                    onClick: () =>
                                      setNumberPicker(
                                        document
                                          .querySelector(`[aria-label="${t("more")}"]`)
                                          ?.getBoundingClientRect() ?? new DOMRect(innerWidth - 240, 40, 0, 0),
                                      ),
                                  },
                                  ...(sheetSettings.margins
                                    ? [
                                        {
                                          icon: <RotateCcw size={16} />,
                                          label: t("sheetMarginsReset"),
                                          onClick: () => ydoc && writeSheetSettings(ydoc, { margins: null }),
                                        },
                                      ]
                                    : []),
                                ]
                              : []),
                          ],
                        },
                      ]),
                  ...(isDatabase || !ydoc
                    ? []
                    : [{ icon: <Palette size={16} />, label: t("docStyle"), onClick: () => setDocStyleOpen(true) }]),
                  {
                    icon: <Download size={16} />,
                    label: t("exportMenu"),
                    items: [
                      { icon: <Download size={16} />, label: t("exportMd"), onClick: exportMarkdown },
                      ...(isDatabase
                        ? []
                        : [
                            { icon: <CodeXml size={16} />, label: t("exportHtml"), onClick: exportHtml },
                            { icon: <Printer size={16} />, label: t("print"), onClick: () => setPrintOpen(true) },
                          ]),
                    ],
                  },
                  "separator" as const,
                  ...(isDatabase
                    ? []
                    : [{ icon: <ImagePlus size={16} />, label: t("addCaptions"), onClick: () => void addCaptions() }]),
                  {
                    icon: <ALargeSmall size={16} />,
                    label: t("smallText"),
                    checked: !!page.small_text,
                    onClick: () => saveMeta({ small_text: !page.small_text }),
                  },
                  ...(sheet
                    ? []
                    : [
                        {
                          icon: <MoveHorizontal size={16} />,
                          label: t("fullWidth"),
                          checked: !!page.full_width,
                          onClick: () => saveMeta({ full_width: !page.full_width }),
                        },
                      ]),
                  {
                    icon: <Lock size={16} />,
                    label: t("lockPage"),
                    checked: !!page.locked,
                    onClick: () => saveMeta({ locked: !page.locked }),
                  },
                  "separator",
                  {
                    icon: <Copy size={16} />,
                    label: t("duplicate"),
                    onClick: async () => {
                      const copyId = await duplicatePage(id, t("copySuffix"));
                      await refreshPages();
                      navigate({ view: "page", id: copyId });
                    },
                  },
                  {
                    icon: <CornerUpRight size={16} />,
                    label: t("moveTo"),
                    onClick: () => useStore.setState({ moveIds: [id] }),
                  },
                  ...(isDatabase
                    ? []
                    : [
                        { icon: <History size={16} />, label: t("history"), onClick: () => setHistoryOpen(true) },
                        {
                          icon: <BookmarkPlus size={16} />,
                          label: t("saveAsTemplate"),
                          onClick: () =>
                            editor.current && saveTemplate(title || t("untitled"), editor.current.docState(), id),
                        },
                      ]),
                  "separator",
                  {
                    icon: <Trash2 size={16} />,
                    label: t("moveToTrash"),
                    onClick: () => moveToTrash(page),
                  },
                  "separator",
                  {
                    note: `${stats.words.toLocaleString(lang)} ${t("words")} · ${stats.chars.toLocaleString(lang)} ${t("characters")}`,
                  },
                ]}
              />
            </span>
          </>
        }
      >
        {trail.map((p, i) => (
          <Fragment key={p.id}>
            {i > 0 && <span className="text-faint">/</span>}
            <button
              onClick={() => navigate({ view: "page", id: p.id })}
              className={`flex h-6 min-w-0 items-center gap-1.5 rounded px-1.5 hover:bg-hover ${
                i < trail.length - 1 ? "max-sm:hidden" : ""
              }`}
            >
              <PageIcon page={p} size={16} />
              <span className="max-w-40 truncate">{p.title || t("untitled")}</span>
            </button>
          </Fragment>
        ))}
      </TopBar>

      {page.cover && (
        <div className="group/cover relative h-[26vh] max-h-[280px] min-h-[140px] w-full bg-panel">
          <Cover value={page.cover} />
          {!page.locked && (
            <div className="absolute bottom-3 right-3 flex overflow-hidden rounded-md bg-pop text-xs text-muted opacity-0 shadow-pop focus-within:opacity-100 group-hover/cover:opacity-100 max-md:opacity-100">
              <button
                className="h-7 px-2 hover:bg-hover"
                onClick={(e) => setCoverPicker(e.currentTarget.getBoundingClientRect())}
              >
                {t("changeCover")}
              </button>
              <button className="h-7 px-2 hover:bg-hover" onClick={() => saveMeta({ cover: null })}>
                {t("removeCover")}
              </button>
            </div>
          )}
        </div>
      )}
      <input
        ref={coverInput}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          try {
            await saveMeta({ cover: await saveFile(file) });
          } catch {
            notify(t("fileTooLarge"));
          }
        }}
      />
      {numberPicker && ydoc && (
        <Popover anchor={numberPicker} onClose={() => setNumberPicker(null)} width={220} align="right">
          <label className="flex items-center justify-between gap-2 p-1.5">
            <span>{t("sheetFirstNumber")}</span>
            <input
              type="number"
              min={0}
              max={9999}
              autoFocus
              defaultValue={sheetSettings.firstNumber}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10);
                if (Number.isInteger(n) && n >= 0) writeSheetSettings(ydoc, { firstNumber: Math.min(9999, n) });
              }}
              onKeyDown={(e) => e.key === "Enter" && setNumberPicker(null)}
              className="h-7 w-16 rounded bg-hover px-2 text-right"
            />
          </label>
        </Popover>
      )}
      {coverPicker && (
        <Popover anchor={coverPicker} onClose={() => setCoverPicker(null)} width={236} align="right">
          <div className="grid grid-cols-5 gap-1.5 p-1.5">
            {COVER_COLORS.map((c) => (
              <button
                key={c}
                aria-label={c}
                className="h-8 rounded shadow-[inset_0_0_0_1px_var(--color-line)]"
                style={{ background: c }}
                onClick={() => {
                  setCoverPicker(null);
                  void saveMeta({ cover: `color:${c}` });
                }}
              />
            ))}
          </div>
          <button
            className="flex h-7 w-full items-center gap-2 rounded px-2 hover:bg-hover"
            onClick={() => {
              setCoverPicker(null);
              coverInput.current?.click();
            }}
          >
            <ImagePlus size={16} className="text-muted" />
            {t("uploadImage")}
          </button>
        </Popover>
      )}

      {editorCss && <style>{editorCss}</style>}
      <div
        className={`mx-auto pb-40 ${page.full_width || isDatabase || sheet ? "" : "max-w-[900px]"} ${sheet ? "sheet-mode" : ""} ${
          page.font === "sans" ? "" : `page-${page.font}`
        } ${page.small_text ? "page-small" : ""} ${textStyle ? styleScope(textStyle.id) : ""} ${ownStyle ? "nt-ds" : ""}`}
        // Langue du document (coupure des mots de l'éditeur), si elle n'est pas celle de l'interface.
        lang={docStyle.lang || undefined}
      >
        <SheetFrame
          sheet={
            sheet && {
              layout: sheet,
              columns,
              margins: sheetMargins(look, printSettings),
              bands: docStyleBands(docStyle) ??
                styleBands(textStyle?.config) ?? { header: printSettings.header, footer: printSettings.footer },
              bandsOnFirstPage: !sheetSettings.cover && printSettings.bandsOnFirstPage,
              bandsOnCover: !!resolveDocStyle(docStyle).bandsOnCover,
              onSheets: (info) => (sheetInfo.current = info),
              ctx: bandContext(),
              fontSize: sheetFontSize(look, printSettings, !!page.small_text),
              onBackgroundClick: () => editor.current?.focusEnd(),
              onHeadingPages: (pages) => (headingPages.current = pages),
              getEditor: () => editor.current?.editor() ?? null,
              setSpacers: setSheetSpacers,
              firstNumber: sheetSettings.firstNumber,
              breakBeforeH1: printSettings.breakBeforeH1,
              h1Break: resolveDocStyle(docStyle).headings?.h1?.pageBreakBefore,
              onMarginsChange: (margins) => ydoc && writeSheetSettings(ydoc, { margins }),
              above: sheetSettings.showTitle ? undefined : head,
            }
          }
          overlay={!isDatabase && <InkLayer doc={ydoc} active={drawing} onDone={stopDrawing} />}
        >
        {sheet && sheetSettings.showTitle ? <div className="sheet-head">{head}</div> : !sheet && head}

        {isDatabase && <DatabaseView page={page} />}
        <div className={isDatabase ? "hidden" : "mt-2"}>
          {doc && !isDatabase && (
            <PageEditor
              key={doc.rev}
              ref={editor}
              pageId={id}
              initialDoc={doc.ydoc}
              saveOnMount={doc.rev > 0}
              shareId={page.share_id}
              onShareState={setShare}
              commentsOpen={commentsOpen}
              onCommentCount={setCommentCount}
              onCloseComments={() => setCommentsOpen(false)}
              editable={!page.locked && !readOnly}
              onFirstEdit={() => setPristine(false)}
              onDoc={setYdoc}
            />
          )}
        </div>
        </SheetFrame>

        {pristine && !page.locked && !isDatabase && (
          <div className="mt-6 px-(--page-pad) text-muted">
            <p className="mb-1 text-faint">{t("template")}</p>
            <div className="-mx-1.5">
              {custom.map((tpl) => (
                <div key={tpl.id} className="group flex h-8 items-center rounded-md hover:bg-hover">
                  <button
                    onClick={() => applyDoc(tpl.ydoc, "")}
                    className="flex h-full min-w-0 flex-1 items-center gap-2 px-1.5 text-left text-[15px]"
                  >
                    <BookmarkPlus size={18} strokeWidth={1.75} />
                    <span className="truncate">{tpl.name}</span>
                  </button>
                  <IconButton
                    label={t("delete")}
                    className="mr-1 size-6 opacity-0 focus:opacity-100 group-hover:opacity-100"
                    onClick={async () => {
                      await deleteTemplate(tpl.id);
                      setCustom(await listTemplates());
                    }}
                  >
                    <Trash2 size={14} />
                  </IconButton>
                </div>
              ))}
              {TEMPLATES.map(([tid, key]) => (
                <button
                  key={tid}
                  onClick={() => editor.current?.applyTemplate(template(tid, lang))}
                  className="flex h-8 w-full items-center gap-2 rounded-md px-1.5 text-left text-[15px] hover:bg-hover"
                >
                  <FileText size={18} strokeWidth={1.75} />
                  {t(key)}
                </button>
              ))}
              <button
                onClick={() => saveMeta({ kind: "database" })}
                className="flex h-8 w-full items-center gap-2 rounded-md px-1.5 text-left text-[15px] hover:bg-hover"
              >
                <Table2 size={18} strokeWidth={1.75} />
                {t("database")}
              </button>
            </div>
          </div>
        )}

        {!isDatabase && <PageList title={t("subpages")} pages={pages.filter((p) => p.parent_id === id)} />}
        <PageList title={t("backlinks")} pages={mentions} />
        {shareOpen && (
          <ShareDialog
            page={page}
            peers={share.peers}
            online={share.online}
            role={share.role}
            getDoc={() => editor.current?.docState() ?? null}
            onClose={() => setShareOpen(false)}
          />
        )}
        {docStyleOpen && ydoc && (
          <DocStyleDialog doc={ydoc} style={docStyle} readOnly={!canWrite} onClose={() => setDocStyleOpen(false)} />
        )}
        {printOpen && (
          <PrintDialog
            ctx={bandContext()}
            title={title || t("untitled")}
            hasStyle={!!textStyle}
            forced={{
              bands: docStyleBands(docStyle) ?? styleBands(textStyle?.config) ?? undefined,
              paper: sheet ? { format: "A4", orientation: sheet === "a4-landscape" ? "landscape" : "portrait" } : undefined,
            }}
            onSheetOrientation={(o) => saveMeta({ layout: o === "landscape" ? "a4-landscape" : "a4" })}
            onEditStyle={() => {
              setPrintOpen(false);
              useStore.setState({ stylesOpen: textStyle?.id ?? true });
            }}
            onClose={() => setPrintOpen(false)}
            onPrint={exportPdf}
          />
        )}
        {historyOpen && (
          <HistoryDialog
            pageId={id}
            onClose={() => setHistoryOpen(false)}
            onRestore={async (version) => {
              setHistoryOpen(false);
              await applyDoc(version.ydoc, version.body);
            }}
          />
        )}
      </div>
    </>
  );
}
