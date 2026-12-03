import { createReactStyleSpec, useBlockNoteEditor, useComponentsContext, useEditorState } from "@blocknote/react";
import { Type } from "lucide-react";
import { cleanFont, cleanFontSize, STYLE_FONTS } from "../data/styles";
export { cleanFont, cleanFontSize };
import { useT, type Key } from "../i18n";

/**
 * Police et taille d'un morceau de texte choisi (barre de mise en forme), en plus du style de la
 * page. Seules des valeurs connues sont appliquées : police de la liste, taille entre 6 et 96 pt.
 */
export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72] as const;


export const FontStyle = createReactStyleSpec(
  { type: "font", propSchema: "string" },
  {
    render: ({ value, contentRef }) => {
      const font = cleanFont(value);
      return <span ref={contentRef} data-font={font ?? undefined} style={font ? { fontFamily: STYLE_FONTS[font] } : undefined} />;
    },
  },
);

export const FontSizeStyle = createReactStyleSpec(
  { type: "fontSize", propSchema: "string" },
  {
    render: ({ value, contentRef }) => {
      const size = cleanFontSize(value);
      return <span ref={contentRef} data-font-size={size ?? undefined} style={size ? { fontSize: `${size}pt` } : undefined} />;
    },
  },
);

export const FONT_LABEL: Record<string, Key> = {
  sans: "sfSans",
  serif: "sfSerif",
  mono: "sfMono",
  rounded: "sfRounded",
  humanist: "sfHumanist",
  geometric: "sfGeometric",
  oldstyle: "sfOldstyle",
  slab: "sfSlab",
  handwritten: "sfHandwritten",
  comic: "sfComic",
  impact: "sfImpact",
  helvetica: "sfHelvetica",
  verdana: "sfVerdana",
};

/** Menus de la barre : police, puis taille, appliquées à la sélection. */
function StyleSelect({ kind }: { kind: "font" | "fontSize" }) {
  const t = useT();
  const Components = useComponentsContext()!;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const editor = useBlockNoteEditor<any, any, any>();
  const active = useEditorState({
    editor,
    selector: ({ editor }) => {
      if (!editor.isEditable || !(kind in editor.schema.styleSchema)) return undefined;
      const styles = editor.getActiveStyles() as Record<string, unknown>;
      return String(styles[kind] ?? "");
    },
  });
  if (active === undefined) return null;
  const apply = (value: string | null) => {
    editor.focus();
    if (value) editor.addStyles({ [kind]: value });
    else editor.removeStyles({ [kind]: active || "x" });
  };
  const items =
    kind === "font"
      ? [
          { text: t("fontDefault"), icon: <Type size={16} />, onClick: () => apply(null), isSelected: !cleanFont(active) },
          ...Object.keys(STYLE_FONTS).map((f) => ({
            text: t(FONT_LABEL[f]),
            icon: (
              <span style={{ fontFamily: STYLE_FONTS[f] }} className="w-4 text-center text-[13px] leading-none">
                Aa
              </span>
            ),
            onClick: () => apply(f),
            isSelected: active === f,
          })),
        ]
      : [
          { text: t("sizeDefault"), icon: <Type size={14} />, onClick: () => apply(null), isSelected: !cleanFontSize(active) },
          ...FONT_SIZES.map((s) => ({
            text: `${s} pt`,
            icon: null,
            onClick: () => apply(String(s)),
            isSelected: cleanFontSize(active) === s,
          })),
        ];
  return (
    <span className={`nt-style-select nt-${kind}`} data-active={active || undefined}>
      <Components.FormattingToolbar.Select className="bn-select" items={items} portalElement={null} />
    </span>
  );
}

export const FontSelect = () => <StyleSelect kind="font" />;
export const FontSizeSelect = () => <StyleSelect kind="fontSize" />;
