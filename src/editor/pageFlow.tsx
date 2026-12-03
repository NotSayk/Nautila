/**
 * Mise en page des feuilles dans l'éditeur : saut de page, saut de section (orientation et colonnes
 * de texte de la suite) et note de bas de page. Les feuilles (src/views/Sheet.tsx) lisent ces blocs
 * dans la page affichée ; l'export les reprend pour le PDF.
 */
import { createExtension, createPageBreakBlockSpec } from "@blocknote/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { createReactBlockSpec, createReactInlineContentSpec } from "@blocknote/react";
import { useRef, useState } from "react";
import { useT } from "../i18n";

export const PageBreak = createPageBreakBlockSpec;

/** Orientation d'une section : celle de la page (""), portrait ou paysage. */
export type SectionOrientation = "" | "portrait" | "landscape";
export type Section = { orientation: SectionOrientation; columns: 1 | 2 };

/** Section lue sur un bloc (props, ou attributs du rendu). */
export function cleanSection(raw: { orientation?: unknown; columns?: unknown }): Section {
  return {
    orientation: raw.orientation === "landscape" || raw.orientation === "portrait" ? raw.orientation : "",
    columns: Number(raw.columns) === 2 ? 2 : 1,
  };
}

/** Section où se trouve le curseur : celle du dernier saut de section qui le précède. */
export function currentSection(editor: {
  document: { id: string; type: string; props: Record<string, unknown> }[];
  getTextCursorPosition: () => { block: { id: string } };
}): Section {
  const at = editor.getTextCursorPosition().block.id;
  let section: Section = { orientation: "", columns: 1 };
  for (const b of editor.document) {
    if (b.id === at) break;
    if (b.type === "sectionBreak") section = cleanSection(b.props);
  }
  return section;
}

/** Saut de section : la suite commence sur une nouvelle feuille, avec son orientation et ses colonnes. */
export const SectionBreak = createReactBlockSpec(
  {
    type: "sectionBreak",
    propSchema: { orientation: { default: "" }, columns: { default: 1 } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const t = useT();
      const s = cleanSection(block.props);
      const set = (patch: Partial<typeof s>) => editor.updateBlock(block, { props: { ...s, ...patch } });
      return (
        <div
          className="section-break"
          contentEditable={false}
          data-section-orientation={s.orientation}
          data-section-columns={s.columns}
        >
          <span className="section-break-label">{t("sectionBreak")}</span>
          {editor.isEditable ? (
            <>
              <select
                aria-label={t("sectionOrientation")}
                value={s.orientation}
                onChange={(e) => set({ orientation: e.target.value as SectionOrientation })}
              >
                <option value="">{t("sectionPageOrientation")}</option>
                <option value="portrait">{t("sheetPortrait")}</option>
                <option value="landscape">{t("sheetLandscape")}</option>
              </select>
              <select
                aria-label={t("sectionColumns")}
                value={s.columns}
                onChange={(e) => set({ columns: Number(e.target.value) === 2 ? 2 : 1 })}
              >
                <option value={1}>{t("textOneColumn")}</option>
                <option value={2}>{t("textTwoColumns")}</option>
              </select>
            </>
          ) : (
            <span>
              {t(s.orientation === "landscape" ? "sheetLandscape" : s.orientation ? "sheetPortrait" : "sectionPageOrientation")} ·{" "}
              {t(s.columns === 2 ? "textTwoColumns" : "textOneColumn")}
            </span>
          )}
        </div>
      );
    },
    toExternalHTML: () => <hr />,
  },
);

/** Note de bas de page : un numéro dans le texte, le contenu en bas de la feuille (ou en fin de document). */
export const Footnote = createReactInlineContentSpec(
  { type: "footnote", propSchema: { text: { default: "" } }, content: "none" },
  {
    render: ({ inlineContent, updateInlineContent, editor }) => {
      const t = useT();
      const text = inlineContent.props.text;
      const [editing, setEditing] = useState(text === "" && editor.isEditable);
      const ref = useRef<HTMLSpanElement>(null);
      /** Fin de la saisie au clavier : le curseur revient dans le texte, juste après l'appel de note. */
      const backToText = () => {
        const view = editor.prosemirrorView;
        const el = ref.current;
        if (!view || !el?.isConnected) return;
        try {
          const before = view.posAtDOM(el, 0);
          const node = view.state.doc.nodeAt(before);
          const after = node?.type.name === "footnote" ? before + node.nodeSize : before + 1;
          view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, Math.min(after, view.state.doc.content.size))));
        } catch {
          /* position introuvable : le curseur reste où il était */
        }
        view.focus();
      };
      return (
        <span ref={ref} className="footnote-ref" contentEditable={false} title={text || t("footnoteEmpty")} data-footnote={text}>
          <button
            type="button"
            className="footnote-number"
            aria-label={t("footnote")}
            onClick={() => editor.isEditable && setEditing(true)}
          />
          {editing && (
            <textarea
              autoFocus
              rows={3}
              className="footnote-source"
              placeholder={t("footnotePlaceholder")}
              value={text}
              onChange={(e) => updateInlineContent({ type: "footnote", props: { text: e.target.value } })}
              onBlur={() => setEditing(false)}
              onKeyDown={(e) => {
                if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
                  e.preventDefault();
                  e.currentTarget.blur();
                  backToText();
                }
              }}
            />
          )}
        </span>
      );
    },
    toExternalHTML: ({ inlineContent }) => <sup>[{inlineContent.props.text}]</sup>,
  },
);

/** Ctrl+Entrée (Cmd+Entrée) : saut de page après le bloc courant, le curseur passe dessous. */
export const pageBreakShortcut = createExtension({
  key: "pageBreakShortcut",
  keyboardShortcuts: {
    "Mod-Enter": ({ editor }) => {
      const schema = editor.schema.blockSchema as Record<string, unknown>;
      if (!schema.pageBreak || !editor.isEditable) return false;
      editor.transact(() => {
        const { block } = editor.getTextCursorPosition();
        const [, next] = editor.insertBlocks([{ type: "pageBreak" }, { type: "paragraph" }] as never, block, "after");
        editor.setTextCursorPosition(next, "start");
      });
      return true;
    },
  },
});

/**
 * Espaces de coupure des feuilles : un espace (sans contenu, hors du document) inséré au début d'une
 * ligne pousse la suite d'un paragraphe en haut de la feuille suivante. Ce ne sont que des
 * décorations : rien n'est écrit dans la page, ni dans l'historique.
 */
const spacerKey = new PluginKey<DecorationSet>("sheetSpacers");

export const sheetSpacers = createExtension({
  key: "sheetSpacers",
  prosemirrorPlugins: [
    new Plugin<DecorationSet>({
      key: spacerKey,
      state: {
        init: () => DecorationSet.empty,
        apply: (tr, set) => (tr.getMeta(spacerKey) as DecorationSet | undefined) ?? set.map(tr.mapping, tr.doc),
      },
      props: { decorations: (state) => spacerKey.getState(state) },
    }),
  ],
});

/**
 * Espace demandé dans un bloc, au début de la ligne qui commence à `offset` (position naturelle, sans
 * les espaces) ; `at` est le premier caractère de cette ligne dans la page affichée.
 */
export type TextSpacer = { id: string; offset: number; at: { node: Node; offset: number }; height: number };

const spacerElement = (height: number) => () => {
  const el = document.createElement("span");
  el.className = "sheet-spacer";
  el.contentEditable = "false";
  el.setAttribute("aria-hidden", "true");
  el.style.cssText = `display:block;height:${height}px;pointer-events:none`;
  el.dataset.height = String(height);
  return el;
};

/** Échelle d'affichage d'un élément (feuilles réduites ou zoomées). */
export function displayScale(el: HTMLElement) {
  return el.offsetHeight > 0 ? el.getBoundingClientRect().height / el.offsetHeight || 1 : 1;
}

/** Espaces déjà posés dans un bloc : position (dans le bloc tel qu'affiché, en pixels de la feuille) et hauteur. */
export function blockSpacers(outer: HTMLElement, scale = displayScale(outer)): { top: number; height: number }[] {
  const base = outer.getBoundingClientRect().top;
  return [...outer.querySelectorAll<HTMLElement>(".sheet-spacer")].map((el) => ({
    top: (el.getBoundingClientRect().top - base) / scale,
    height: Number(el.dataset.height) || el.offsetHeight,
  }));
}

/** Position naturelle (sans les espaces) d'un point du bloc tel qu'affiché. */
export function naturalOffset(actual: number, spacers: { top: number; height: number }[]) {
  let n = actual;
  for (const s of spacers) if (s.top < actual - 0.5) n -= s.height;
  return n;
}

/**
 * Pose les espaces demandés (et retire les autres). Sans changement, rien n'est envoyé à l'éditeur :
 * la mise en page des feuilles se stabilise.
 */
export function setTextSpacers(view: EditorView, wanted: TextSpacer[]) {
  const found: { pos: number; height: number }[] = [];
  for (const s of wanted) {
    if (!s.at.node.isConnected || !view.dom.contains(s.at.node)) continue;
    let pos: number;
    try {
      pos = view.posAtDOM(s.at.node, s.at.offset);
    } catch {
      continue;
    }
    if (pos < 0 || pos > view.state.doc.content.size) continue;
    found.push({ pos, height: Math.max(0, Math.round(s.height)) });
  }
  found.sort((a, b) => a.pos - b.pos);
  // Comparaison avec les espaces réellement posés (une modification du texte peut en avoir retiré).
  const current = (spacerKey.getState(view.state)?.find() ?? []).map((d) => ({
    pos: d.from,
    height: (d.spec as { height?: number }).height,
  }));
  if (JSON.stringify(current) === JSON.stringify(found)) return;
  const set = DecorationSet.create(
    view.state.doc,
    found.map(({ pos, height }) =>
      Decoration.widget(pos, spacerElement(height), { side: -1, key: `sp-${pos}-${height}`, ignoreSelection: true, height }),
    ),
  );
  view.dispatch(view.state.tr.setMeta(spacerKey, set).setMeta("addToHistory", false));
}
