import {
  BlockNoteSchema,
  createBlockSpec,
  createCodeBlockSpec,
  createImageBlockConfig,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
  imageParse,
  imageRender,
  imageToExternalHTML,
} from "@blocknote/core";
import { codeBlockOptions } from "./highlight";
import { withMultiColumn } from "@blocknote/xl-multi-column";
import { createReactBlockSpec, createReactInlineContentSpec } from "@blocknote/react";
import katex from "katex";
import "katex/dist/katex.min.css";
import { FileText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { useStore } from "../store";
import { EmojiPicker } from "../views/EmojiPicker";
import { DatabaseView } from "../views/database/DatabaseView";
import { Bibliography, Cite, SyncedBlock } from "./extras";
import { AudioNote, PdfBlock, Sketch } from "./media";
import { CommentBlock, CoverPage, Spacer } from "./layoutBlocks";
import { Footnote, PageBreak, SectionBreak } from "./pageFlow";
import { tocRange } from "./mdExtensions";
import { FontSizeStyle, FontStyle } from "./textStyles";

function renderLatex(latex: string, displayMode: boolean) {
  return katex.renderToString(latex, { displayMode, throwOnError: false });
}

/** Zone de texte qui grandit avec son contenu. */
function AutoTextarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [props.value]);
  return <textarea ref={ref} rows={1} {...props} />;
}

const MathBlock = createReactBlockSpec(
  { type: "mathBlock", propSchema: { latex: { default: "" }, numbered: { default: false } }, content: "none" },
  {
    render: ({ block, editor }) => {
      const t = useT();
      const latex = block.props.latex;
      const [editing, setEditing] = useState(latex === "" && editor.isEditable);
      return (
        <div className="math-block" data-numbered={block.props.numbered || undefined} contentEditable={false}>
          {editor.isEditable && (
            <button
              className="math-number-toggle"
              title={t("numberEquation")}
              aria-label={t("numberEquation")}
              aria-pressed={block.props.numbered}
              onClick={() => editor.updateBlock(block, { props: { numbered: !block.props.numbered } })}
            >
              (n)
            </button>
          )}
          <div
            className="math-block-preview"
            onClick={() => editor.isEditable && setEditing(true)}
            {...(latex
              ? { dangerouslySetInnerHTML: { __html: renderLatex(latex, true) } }
              : { children: <span className="math-empty">{t("emptyFormula")}</span> })}
          />
          {editing && (
            <AutoTextarea
              autoFocus
              className="math-source"
              spellCheck={false}
              placeholder="\int_0^1 x^2 \, dx"
              value={latex}
              onChange={(e) => editor.updateBlock(block, { props: { latex: e.target.value } })}
              onBlur={() => setEditing(false)}
              onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}
            />
          )}
        </div>
      );
    },
    // Export (Markdown, copier-coller) : un bloc de code garde le LaTeX intact.
    toExternalHTML: ({ block }) => (
      <pre>
        <code className="language-latex">{block.props.latex}</code>
      </pre>
    ),
  },
);

const Flashcard = createReactBlockSpec(
  { type: "flashcard", propSchema: { front: { default: "" }, back: { default: "" } }, content: "none" },
  {
    render: ({ block, editor }) => {
      const t = useT();
      const field = (name: "front" | "back", label: string) => (
        <label className="flashcard-field">
          <span>{label}</span>
          <AutoTextarea
            value={block.props[name]}
            readOnly={!editor.isEditable}
            onChange={(e) => editor.updateBlock(block, { props: { [name]: e.target.value } })}
          />
        </label>
      );
      return (
        <div className="flashcard" contentEditable={false}>
          {field("front", t("question"))}
          {field("back", t("answer"))}
        </div>
      );
    },
    toExternalHTML: ({ block }) => (
      <blockquote>
        <p>
          <strong>Q :</strong> {block.props.front}
        </p>
        <p>
          <strong>R :</strong> {block.props.back}
        </p>
      </blockquote>
    ),
  },
);

const InlineMath = createReactInlineContentSpec(
  { type: "math", propSchema: { latex: { default: "" } }, content: "none" },
  {
    render: ({ inlineContent, updateInlineContent, editor }) => {
      const latex = inlineContent.props.latex;
      const [editing, setEditing] = useState(latex === "" && editor.isEditable);
      return (
        <span className="math-inline" contentEditable={false}>
          <span
            onClick={() => editor.isEditable && setEditing(true)}
            dangerouslySetInnerHTML={{ __html: renderLatex(latex || "\\square", false) }}
          />
          {editing && (
            <input
              autoFocus
              className="math-inline-source"
              spellCheck={false}
              placeholder="x^2"
              value={latex}
              onChange={(e) => updateInlineContent({ type: "math", props: { latex: e.target.value } })}
              onBlur={() => setEditing(false)}
              onKeyDown={(e) => (e.key === "Escape" || e.key === "Enter") && e.currentTarget.blur()}
            />
          )}
        </span>
      );
    },
    toExternalHTML: ({ inlineContent }) => <code>${inlineContent.props.latex}$</code>,
  },
);

const PageLink = createReactInlineContentSpec(
  { type: "pageLink", propSchema: { pageId: { default: "" } }, content: "none" },
  {
    render: ({ inlineContent }) => {
      const t = useT();
      const id = inlineContent.props.pageId;
      const page = useStore((s) => s.pages.find((p) => p.id === id));
      const navigate = useStore((s) => s.navigate);
      return (
        <span
          className={`page-link${page ? "" : " page-link-missing"}`}
          contentEditable={false}
          onClick={() => page && navigate({ view: "page", id })}
        >
          {page?.icon ?? <FileText size={14} />}
          {page ? page.title || t("untitled") : t("pageMissing")}
        </span>
      );
    },
    toExternalHTML: ({ inlineContent }) => {
      const id = inlineContent.props.pageId;
      const title = useStore.getState().pages.find((p) => p.id === id)?.title;
      return <a href={`#/page/${id}`}>{title || id}</a>;
    },
  },
);

/** Identifiant d'un langage de code connu (alias compris), sinon texte brut. */
export function languageId(name: string): string {
  const wanted = name.trim().toLowerCase();
  for (const [id, lang] of Object.entries(codeBlockOptions.supportedLanguages))
    if (id === wanted || lang.aliases?.some((a) => a === wanted)) return id;
  return "text";
}

// Un bloc de code collé ou importé peut porter un alias (« js ») ou un langage
// inconnu, que le rendu d'origine refuse en levant une erreur : on le normalise.
const codeBlock = createCodeBlockSpec(codeBlockOptions);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const renderCode = codeBlock.implementation.render as (this: unknown, block: any, editor: any) => any;
codeBlock.implementation.render = function (block, editor) {
  const language = languageId(block.props.language);
  const fixed = language === block.props.language ? block : { ...block, props: { ...block.props, language } };
  return renderCode.call(this, fixed, editor);
};

// Image de BlockNote, avec en plus l'habillage (« float » : l'image à gauche ou à droite, le texte
// autour). Rotation et rognage produisent une nouvelle image (voir ImageTools.tsx).
type ImageConfig = ReturnType<Extract<typeof createImageBlockConfig, (options: never) => unknown>>;
const imageConfig = (createImageBlockConfig as (options: object) => ImageConfig)({});
// « fit » : largeur minimale (% du texte) à laquelle l'image peut être réduite pour tenir en bas de
// page ; « defer » : les paragraphes suivants remplissent d'abord la page (voir export/printLayout.ts).
const imagePropSchema = {
  ...imageConfig.propSchema,
  float: { default: "" },
  fit: { default: 0 },
  defer: { default: false },
  // Largeur donnée en % du texte, et la largeur (px) qu'elle donnait alors : voir imageWidthPercent.
  relWidth: { default: 0 },
  relWidthPx: { default: 0 },
} as const;
/* eslint-disable @typescript-eslint/no-explicit-any -- les fonctions de BlockNote sont typées pour son image d'origine */
const ImageBlock = createBlockSpec(
  { type: "image" as const, propSchema: imagePropSchema, content: "none" as const },
  {
    meta: { fileBlockAccept: ["image/*"] },
    parse: imageParse({}) as any,
    render: imageRender({}) as any,
    toExternalHTML: imageToExternalHTML({}) as any,
    runsBefore: ["file"],
  },
);
/* eslint-enable @typescript-eslint/no-explicit-any */

const Callout = createReactBlockSpec(
  { type: "callout", propSchema: { icon: { default: "💡" } }, content: "inline" },
  {
    render: ({ block, editor, contentRef }) => {
      const [anchor, setAnchor] = useState<DOMRect | null>(null);
      return (
        <div className="callout">
          <button
            contentEditable={false}
            className="callout-icon"
            onClick={(e) => editor.isEditable && setAnchor(e.currentTarget.getBoundingClientRect())}
          >
            {block.props.icon}
          </button>
          {anchor && (
            <EmojiPicker
              anchor={anchor}
              onClose={() => setAnchor(null)}
              onPick={(icon) => editor.updateBlock(block, { props: { icon } })}
            />
          )}
          <div className="callout-text" ref={contentRef} />
        </div>
      );
    },
    toExternalHTML: ({ block, contentRef }) => (
      <blockquote>
        <p>
          {block.props.icon} <span ref={contentRef} />
        </p>
      </blockquote>
    ),
  },
);

type Heading = { id: string; level: number; text: string };

/** Titres du sommaire (sans ceux marqués « hors sommaire »). */
function collectHeadings(blocks: any[], out: Heading[] = []): Heading[] {
  for (const b of blocks) {
    if (b.type === "heading" && Array.isArray(b.content) && !b.props?.tocExclude) {
      const text = b.content.map((c: any) => (c.type === "text" ? c.text : "")).join("");
      if (text.trim()) out.push({ id: b.id, level: b.props.level, text });
    }
    if (b.children?.length) collectHeadings(b.children, out);
  }
  return out;
}

type Figure = { id: string; caption: string };

/** Images légendées, dans l'ordre du texte : celles dont la légende est numérotée (Figure 1, 2…). */
export function collectFigures(blocks: any[], out: Figure[] = []): Figure[] {
  for (const b of blocks) {
    // Même condition que l'affichage de la légende sous l'image.
    if (b.type === "image" && b.props?.url && b.props?.caption)
      out.push({ id: b.id, caption: String(b.props.caption) });
    if (b.children?.length) collectFigures(b.children, out);
  }
  return out;
}

const scrollToBlock = (id: string) =>
  document.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });

/**
 * Table des figures : les images légendées, numérotées comme sous l'image quand le style de la page
 * numérote les légendes. Même présentation que le sommaire (pointillés et numéros de page sur les
 * feuilles A4).
 */
const FigureList = createReactBlockSpec(
  { type: "figures", propSchema: {}, content: "none" },
  {
    render: ({ editor }) => {
      const t = useT();
      const [figures, setFigures] = useState<Figure[]>(() => collectFigures(editor.document));
      useEffect(() => {
        const refresh = () =>
          setFigures((prev) => {
            const next = collectFigures(editor.document);
            return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
          });
        refresh();
        return editor.onChange(refresh);
      }, [editor]);
      return (
        <nav className="toc lof" contentEditable={false} aria-label={t("figureList")}>
          {figures.length === 0 && <span className="math-empty">{t("figureListEmpty")}</span>}
          {figures.map((f) => (
            <button
              key={f.id}
              data-figure=""
              data-heading={f.id}
              style={{ paddingLeft: 6 }}
              onClick={() => scrollToBlock(f.id)}
            >
              <span className="toc-text">{f.caption}</span>
              <span className="toc-leader" aria-hidden />
              <span className="toc-page" />
            </button>
          ))}
        </nav>
      );
    },
    toExternalHTML: () => <p />,
  },
);

/**
 * Sommaire. `minLevel`/`maxLevel` : niveaux retenus (maxLevel 0 : ceux du style du document) ;
 * `title` : titre affiché au-dessus, dans le style des titres de niveau 1, hors du sommaire.
 */
const TableOfContents = createReactBlockSpec(
  {
    type: "toc",
    propSchema: { minLevel: { default: 1 }, maxLevel: { default: 0 }, title: { default: "" } },
    content: "none",
  },
  {
    render: ({ editor, block }) => {
      const t = useT();
      const [all, setHeadings] = useState<Heading[]>(() => collectHeadings(editor.document));
      useEffect(() => {
        const refresh = () => setHeadings(collectHeadings(editor.document));
        refresh();
        return editor.onChange(refresh);
      }, [editor]);
      const range = tocRange(block.props);
      const headings = range ? all.filter((h) => h.level >= range.min && h.level <= range.max) : all;
      // Le niveau le plus haut présent n'est pas indenté (même s'il n'y a que des titres de niveau 4, 5…).
      const top = headings.length ? Math.min(...headings.map((h) => h.level)) : 1;
      const title = String(block.props.title ?? "").trim();
      return (
        <div className="toc-block" contentEditable={false}>
        {title && <div className="toc-title">{title}</div>}
        <nav className="toc" data-levels={range ? `${range.min}-${range.max}` : undefined}>
          {headings.length === 0 && <span className="math-empty">{t("tocEmpty")}</span>}
          {headings.map((h) => (
            <button
              key={h.id}
              data-level={h.level}
              data-heading={h.id}
              style={{ paddingLeft: 6 + (h.level - top) * 20 }}
              onClick={() =>
                document
                  .querySelector(`[data-id="${CSS.escape(h.id)}"]`)
                  ?.scrollIntoView({ behavior: "smooth", block: "start" })
              }
            >
              <span className="toc-text">{h.text}</span>
              {/* Pointillés et numéro de page : affichés sur les feuilles A4 (numéro fourni par Sheet). */}
              <span className="toc-leader" aria-hidden />
              <span className="toc-page" />
            </button>
          ))}
        </nav>
        </div>
      );
    },
    toExternalHTML: () => <p />,
  },
);

/** Base de données affichée dans une page ; elle reste une page à part entière. */
const DatabaseEmbed = createReactBlockSpec(
  { type: "databaseEmbed", propSchema: { pageId: { default: "" } }, content: "none" },
  {
    render: ({ block }) => {
      const t = useT();
      const page = useStore((s) => s.pages.find((p) => p.id === block.props.pageId));
      const navigate = useStore((s) => s.navigate);
      if (!page) return <p className="math-empty">{t("pageMissing")}</p>;
      return (
        <div className="media-block" contentEditable={false}>
          <button className="db-embed-title" onClick={() => navigate({ view: "page", id: page.id })}>
            {page.icon} {page.title || t("untitled")}
          </button>
          <DatabaseView page={page} embedded />
        </div>
      );
    },
    toExternalHTML: ({ block }) => <p>{useStore.getState().pages.find((p) => p.id === block.props.pageId)?.title}</p>,
  },
);

/** Titre de BlockNote, qui peut être exclu du sommaire (<!-- hors sommaire -->). */
const HeadingBlock = {
  ...defaultBlockSpecs.heading,
  config: {
    ...defaultBlockSpecs.heading.config,
    propSchema: { ...defaultBlockSpecs.heading.config.propSchema, tocExclude: { default: false } },
  },
};

/**
 * Tableau de BlockNote, avec la hauteur de ses lignes (en px, séparées par des virgules ; vide :
 * hauteur naturelle). Voir RowResize.tsx.
 */
const TableBlock = {
  ...defaultBlockSpecs.table,
  config: {
    ...defaultBlockSpecs.table.config,
    propSchema: {
      ...defaultBlockSpecs.table.config.propSchema,
      rowHeights: { default: "" },
      tableWidth: { default: 0 },
      tableColumns: { default: "" },
      tableColumnsPx: { default: "" },
    },
  },
  implementation: {
    ...defaultBlockSpecs.table.implementation,
    node: defaultBlockSpecs.table.implementation.node.extend({
      addAttributes() {
        return {
          ...this.parent?.(),
          rowHeights: {
            default: "",
            parseHTML: (el: HTMLElement) => el.getAttribute("data-row-heights") ?? "",
            renderHTML: (a: { rowHeights?: string }) => (a.rowHeights ? { "data-row-heights": a.rowHeights } : {}),
          },
          // Largeur choisie (<!-- tableau: largeur 100% … -->), en % du texte ; 0 : largeur du contenu.
          tableWidth: {
            default: 0,
            parseHTML: (el: HTMLElement) => Number(el.getAttribute("data-table-width")) || 0,
            renderHTML: (a: { tableWidth?: number }) => (a.tableWidth ? { "data-table-width": String(a.tableWidth) } : {}),
          },
          // Parts des colonnes telles qu'écrites (« 42% 13% 45% ») et les largeurs (px) qu'elles ont
          // données : read_page les rend telles quelles tant que les colonnes gardent ces largeurs.
          tableColumns: {
            default: "",
            parseHTML: (el: HTMLElement) => el.getAttribute("data-table-columns") ?? "",
            renderHTML: (a: { tableColumns?: string }) => (a.tableColumns ? { "data-table-columns": a.tableColumns } : {}),
          },
          tableColumnsPx: {
            default: "",
            parseHTML: (el: HTMLElement) => el.getAttribute("data-table-columns-px") ?? "",
            renderHTML: (a: { tableColumnsPx?: string }) =>
              a.tableColumnsPx ? { "data-table-columns-px": a.tableColumnsPx } : {},
          },
        };
      },
    }),
  },
};

export const schema = withMultiColumn(
  BlockNoteSchema.create({
    blockSpecs: {
      ...defaultBlockSpecs,
      heading: HeadingBlock,
      table: TableBlock,
      image: ImageBlock(),
      codeBlock,
      mathBlock: MathBlock(),
      flashcard: Flashcard(),
      callout: Callout(),
      toc: TableOfContents(),
      figures: FigureList(),
      audioNote: AudioNote(),
      pdf: PdfBlock(),
      sketch: Sketch(),
      databaseEmbed: DatabaseEmbed(),
      bibliography: Bibliography(),
      syncedBlock: SyncedBlock(),
      pageBreak: PageBreak(),
      sectionBreak: SectionBreak(),
      coverPage: CoverPage(),
      spacer: Spacer(),
      comment: CommentBlock(),
    },
    styleSpecs: {
      ...defaultStyleSpecs,
      font: FontStyle,
      fontSize: FontSizeStyle,
    },
    inlineContentSpecs: {
      ...defaultInlineContentSpecs,
      math: InlineMath,
      pageLink: PageLink,
      cite: Cite,
      footnote: Footnote,
    },
  }),
);

export type NautilaEditor = typeof schema.BlockNoteEditor;
export type NautilaBlock = typeof schema.PartialBlock;
