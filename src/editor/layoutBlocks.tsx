import { createReactBlockSpec } from "@blocknote/react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";

/**
 * Blocs de mise en page des documents : page de garde et espace vertical. Ils viennent surtout du
 * Markdown écrit par une IA (voir mdExtensions.ts), et se modifient ensuite dans l'éditeur.
 */

/** Champs d'une page de garde, dans l'ordre d'affichage. */
export const COVER_FIELDS = ["logo", "institution", "note", "title", "subtitle", "authors", "date"] as const;
export type CoverField = (typeof COVER_FIELDS)[number];
export type CoverProps = Record<CoverField, string>;

/** Hauteur d'un espace vertical, en mm (bornée). */
export const cleanSpace = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(250, Math.max(1, Math.round(n * 2) / 2)) : 10;
};

/** Zone de texte d'une page de garde : invisible tant qu'on ne la touche pas, elle grandit avec son contenu. */
function CoverInput({
  value,
  placeholder,
  className,
  editable,
  onChange,
}: {
  value: string;
  placeholder: string;
  className: string;
  editable: boolean;
  onChange: (v: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);
  if (!editable)
    return value ? (
      <div className={className} style={{ whiteSpace: "pre-line" }}>
        {value}
      </div>
    ) : null;
  return (
    <textarea
      ref={ref}
      rows={1}
      className={`nt-cover-input ${className}`}
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onChange(draft)}
      // Les touches restent dans le champ (pas de nouveau bloc sur Entrée, pas de suppression du bloc).
      onKeyDown={(e) => e.stopPropagation()}
    />
  );
}

function CoverLogo({ url, resolve }: { url: string; resolve?: (url: string) => Promise<string> }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!url) setSrc(null);
    else if (/^https?:|^data:image\//i.test(url) || !resolve) setSrc(url);
    else
      void resolve(url)
        .then((s) => alive && setSrc(s))
        .catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [url, resolve]);
  return src ? <img className="nt-cover-logo" src={src} alt="" /> : null;
}

export const CoverPage = createReactBlockSpec(
  {
    type: "coverPage",
    propSchema: {
      title: { default: "" },
      subtitle: { default: "" },
      authors: { default: "" },
      institution: { default: "" },
      date: { default: "" },
      logo: { default: "" },
      note: { default: "" },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const t = useT();
      const editable = editor.isEditable;
      const p = block.props as CoverProps;
      const set = (field: CoverField) => (value: string) =>
        editor.updateBlock(block, { props: { [field]: value } as Partial<CoverProps> });
      const field = (name: Exclude<CoverField, "logo">) => (
        <CoverInput
          value={p[name]}
          placeholder={t(`cover_${name}` as never)}
          className={`nt-cover-${name}`}
          editable={editable}
          onChange={set(name)}
        />
      );
      return (
        <div className="nt-cover" contentEditable={false} data-cover="">
          <CoverLogo url={p.logo} resolve={editor.resolveFileUrl} />
          {field("institution")}
          {field("note")}
          <div className="nt-cover-main">
            {field("title")}
            {field("subtitle")}
          </div>
          {field("authors")}
          {field("date")}
          {editable && (
            <label className="nt-cover-logo-field">
              {t("cover_logo")}
              <input
                defaultValue={p.logo}
                placeholder="https://…"
                onKeyDown={(e) => e.stopPropagation()}
                onBlur={(e) => e.target.value !== p.logo && set("logo")(e.target.value.trim())}
              />
            </label>
          )}
        </div>
      );
    },
  },
);

export const Spacer = createReactBlockSpec(
  { type: "spacer", propSchema: { height: { default: 10 } }, content: "none" },
  {
    render: ({ block, editor }) => {
      const t = useT();
      const height = cleanSpace(block.props.height);
      return (
        <div className="nt-space" contentEditable={false} style={{ height: `${height}mm` }} data-space={height}>
          {editor.isEditable && (
            <label className="nt-space-label">
              {t("spaceLabel")}
              <input
                type="number"
                min={1}
                max={250}
                step={1}
                defaultValue={height}
                onKeyDown={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v > 0) editor.updateBlock(block, { props: { height: cleanSpace(v) } });
                }}
              />
              mm
            </label>
          )}
        </div>
      );
    },
  },
);

/**
 * Commentaire Markdown gardé tel quel (<!-- … --> qui n'est pas une extension connue : faute de frappe,
 * extension d'une version plus récente, note) : read_page le rend à l'identique, l'impression l'ignore
 * (ou l'applique, si l'export le reconnaît : voir resolveComments dans mdExtensions.ts).
 */
export const CommentBlock = createReactBlockSpec(
  { type: "comment", propSchema: { text: { default: "" }, glue: { default: false } }, content: "none" },
  {
    render: ({ block }) => {
      const t = useT();
      return (
        <div className="nt-comment" contentEditable={false} title={t("commentHint")}>
          {`<!--${block.props.text}-->`}
        </div>
      );
    },
    toExternalHTML: () => <p />,
  },
);
