import { Bold, CaseUpper, Copy, Italic, Plus, Trash2, Underline, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  createStyle,
  deleteStyle,
  NUMBER_FORMATS,
  PAPER_PATTERNS,
  PREVIEW_SELECTORS,
  setDefaultStyle,
  STYLE_ELEMENTS,
  STYLE_FONTS,
  STYLE_PRESETS,
  styleCss,
  updateStyle,
  type ElementStyle,
  type NumberFormat,
  type PaperPattern,
  type StyleConfig,
  type StyleElement,
  type TextStyle,
} from "../data/styles";
import { useT, type Key } from "../i18n";
import { useStore } from "../store";
import { IconButton } from "./common";
import { confirmDialog, Modal } from "./dialogs";

const ELEMENT_LABEL: Record<StyleElement, Key> = {
  title: "elTitle",
  h1: "elH1",
  h2: "elH2",
  h3: "elH3",
  body: "elBody",
  quote: "elQuote",
  toc: "elToc",
};

const FONT_LABEL: Record<string, Key> = {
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

const NUMBER_LABEL: Record<NumberFormat, string> = {
  decimal: "1, 2, 3",
  "upper-roman": "I, II, III",
  "lower-roman": "i, ii, iii",
  "upper-alpha": "A, B, C",
  "lower-alpha": "a, b, c",
};
const PAPER_LABEL: Record<PaperPattern, Key> = {
  lined: "paperLined",
  grid: "paperGrid",
  seyes: "paperSeyes",
  dots: "paperDots",
};
const SIDE_LABEL = { left: "alignLeft", center: "alignCenter", right: "alignRight" } as const;

const PRESET_LABEL: Record<keyof typeof STYLE_PRESETS, Key> = {
  colorful: "presetColorful",
  elegant: "presetElegant",
  notebook: "presetNotebook",
  blank: "presetBlank",
};

const refresh = () => useStore.getState().refreshPages();

/** Couleur facultative : pastille cliquable + bouton pour l'effacer. */
function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | null | undefined;
  onChange: (v: string | null) => void;
}) {
  const t = useT();
  return (
    <span className="flex items-center gap-0.5">
      <label
        title={label}
        className={`relative grid size-7 cursor-pointer place-items-center overflow-hidden rounded-md shadow-[inset_0_0_0_1px_var(--color-line)] ${
          value ? "" : "bg-[repeating-linear-gradient(45deg,transparent_0_4px,var(--color-line)_4px_5px)]"
        }`}
        style={value ? { background: value } : undefined}
      >
        <input
          type="color"
          aria-label={label}
          value={value ?? "#2563eb"}
          onChange={(e) => onChange(e.target.value)}
          className="absolute inset-0 cursor-pointer opacity-0"
        />
      </label>
      {value && (
        <button
          title={t("clearValue")}
          aria-label={`${label} : ${t("clearValue")}`}
          onClick={() => onChange(null)}
          className="grid size-5 place-items-center rounded text-faint hover:bg-hover hover:text-ink"
        >
          <X size={12} />
        </button>
      )}
    </span>
  );
}

function Toggle({
  label,
  on,
  onClick,
  children,
}: {
  label: string;
  on: boolean | undefined;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      title={label}
      aria-label={label}
      aria-pressed={!!on}
      onClick={onClick}
      className={`grid size-7 place-items-center rounded-md ${on ? "bg-active text-ink" : "text-muted hover:bg-hover"}`}
    >
      {children}
    </button>
  );
}

function ElementRow({
  el,
  value,
  onChange,
}: {
  el: StyleElement;
  value: ElementStyle;
  onChange: (next: ElementStyle) => void;
}) {
  const t = useT();
  const set = (patch: Partial<ElementStyle>) => {
    const next: ElementStyle = { ...value, ...patch };
    for (const k of Object.keys(next) as (keyof ElementStyle)[])
      if (next[k] === null || next[k] === undefined || next[k] === false) delete next[k];
    onChange(next);
  };
  const heading = el !== "body";
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 shadow-[inset_0_-1px_0_var(--color-line)]">
      <span className="w-28 shrink-0 font-medium">{t(ELEMENT_LABEL[el])}</span>
      <ColorField label={t("stColor")} value={value.color} onChange={(color) => set({ color })} />
      {heading ? (
        <ColorField label={t("stBackground")} value={value.background} onChange={(background) => set({ background })} />
      ) : (
        <span className="w-[50px]" />
      )}
      <select
        aria-label={t("stFont")}
        title={t("stFont")}
        value={value.font ?? ""}
        onChange={(e) => set({ font: e.target.value || null })}
        className="h-7 w-40 rounded-md bg-hover px-1.5"
      >
        <option value="">{t("sfInherit")}</option>
        {Object.keys(STYLE_FONTS).map((f) => (
          <option key={f} value={f} style={{ fontFamily: STYLE_FONTS[f] }}>
            {t(FONT_LABEL[f])}
          </option>
        ))}
      </select>
      <input
        type="number"
        min={8}
        max={96}
        aria-label={t("stSize")}
        title={t("stSize")}
        placeholder={t("stSize")}
        value={value.size ?? ""}
        onChange={(e) => set({ size: e.target.value ? Number(e.target.value) : null })}
        className="h-7 w-16 rounded-md bg-hover px-1.5 tabular-nums placeholder:text-faint"
      />
      <span className="flex gap-0.5">
        <Toggle label={t("stBold")} on={value.bold} onClick={() => set({ bold: !value.bold })}>
          <Bold size={14} />
        </Toggle>
        <Toggle label={t("stItalic")} on={value.italic} onClick={() => set({ italic: !value.italic })}>
          <Italic size={14} />
        </Toggle>
        <Toggle label={t("stUnderline")} on={value.underline} onClick={() => set({ underline: !value.underline })}>
          <Underline size={14} />
        </Toggle>
        <Toggle label={t("stUppercase")} on={value.uppercase} onClick={() => set({ uppercase: !value.uppercase })}>
          <CaseUpper size={14} />
        </Toggle>
      </span>
    </div>
  );
}

function Preview({ config }: { config: StyleConfig }) {
  const t = useT();
  const css = styleCss(config, ".style-preview", PREVIEW_SELECTORS);
  return (
    <div className="style-preview rounded-lg bg-bg p-4 shadow-[inset_0_0_0_1px_var(--color-line)]">
      <style>{css}</style>
      <div className="sp-body leading-normal">
        <p className="sp-title text-[28px] font-bold leading-tight">{t("previewTitle")}</p>
        <p
          className="sp-h1 mt-3 text-[1.875em] font-semibold leading-tight"
          style={{ "--level": "1.875em" } as React.CSSProperties}
        >
          {t("elH1")}
        </p>
        <p className="mt-1">{t("previewBody")}</p>
        <p className="sp-h2 mt-3 text-[1.5em] font-semibold leading-tight">{t("elH2")}</p>
        <p className="mt-1">{t("previewBody2")}</p>
        <p className="sp-h3 mt-3 text-[1.25em] font-semibold leading-tight">{t("elH3")}</p>
        <p className="sp-quote mt-2 border-l-[3px] border-current pl-3">{t("previewQuote")}</p>
        <div className="mt-3 flex items-end gap-3">
          <div className="h-12 w-20 shrink-0 rounded bg-[linear-gradient(135deg,#bfdbfe,#c4b5fd)]" />
          <p className="sp-caption text-[0.875em] text-muted">{t("previewCaption")}</p>
        </div>
        <div className="sp-toc mt-3 flex flex-col text-[0.9em] text-muted">
          <span data-level="1" className="underline decoration-line underline-offset-4">
            {t("elH1")}
          </span>
          <span data-level="2" className="pl-5 underline decoration-line underline-offset-4">
            {t("elH2")}
          </span>
        </div>
      </div>
    </div>
  );
}

const SELECT = "h-7 rounded-md bg-hover px-1.5";

/** Réglages du style hors des parties du texte : numérotation, fond, légendes, en-tête et pied de page. */
function StyleExtras({ config, onChange }: { config: StyleConfig; onChange: (next: StyleConfig) => void }) {
  const t = useT();
  const numbering = config.numbering ?? {};
  const set = <K extends "numbering" | "paper" | "figures" | "header" | "footer">(key: K, value: StyleConfig[K] | null) => {
    const next = { ...config };
    if (value === null) delete next[key];
    else next[key] = value;
    onChange(next);
  };
  const setNumbering = (patch: Partial<typeof numbering>) => {
    const next = { ...numbering, ...patch };
    for (const k of Object.keys(next) as (keyof typeof next)[]) if (!next[k]) delete next[k];
    set("numbering", next.h1 || next.h2 || next.h3 ? next : null);
  };
  const paper = config.paper ?? {};
  const setPaper = (patch: Partial<typeof paper>) => {
    const next = { ...paper, ...patch };
    for (const k of Object.keys(next) as (keyof typeof next)[]) if (!next[k]) delete next[k];
    set("paper", next.pattern || next.color ? next : null);
  };
  const band = (key: "header" | "footer") => {
    const value = config[key] ?? { left: "", center: "", right: "" };
    return (
      <div className="grid grid-cols-3 gap-1.5">
        {(["left", "center", "right"] as const).map((side) => (
          <input
            key={side}
            value={value[side]}
            maxLength={200}
            aria-label={`${t(key === "header" ? "printHeader" : "printFooter")} – ${t(SIDE_LABEL[side])}`}
            placeholder={t(SIDE_LABEL[side])}
            onChange={(e) => {
              const next = { ...value, [side]: e.target.value };
              set(key, next.left || next.center || next.right ? next : null);
            }}
            className={`h-7 min-w-0 rounded-md bg-hover px-2 placeholder:text-faint ${side === "center" ? "text-center" : side === "right" ? "text-right" : ""}`}
          />
        ))}
      </div>
    );
  };
  return (
    <div className="mt-5 flex flex-col gap-4">
      <section>
        <p className="mb-1.5 text-xs font-medium text-muted">{t("stNumbering")}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {(["h1", "h2", "h3"] as const).map((level) => (
            <label key={level} className="flex items-center gap-1.5">
              {t(ELEMENT_LABEL[level])}
              <select
                value={numbering[level] ?? ""}
                onChange={(e) => setNumbering({ [level]: (e.target.value || undefined) as NumberFormat | undefined })}
                className={SELECT}
              >
                <option value="">{t("numNone")}</option>
                {NUMBER_FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {NUMBER_LABEL[f]}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={!!numbering.nested}
              onChange={(e) => setNumbering({ nested: e.target.checked })}
              className="size-4 accent-(--color-accent)"
            />
            {t("numNested")}
          </label>
        </div>
      </section>

      <section>
        <p className="mb-1.5 text-xs font-medium text-muted">{t("stPaper")}</p>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t("stPaper")}
            value={paper.pattern ?? ""}
            onChange={(e) => setPaper({ pattern: (e.target.value || undefined) as PaperPattern | undefined })}
            className={`${SELECT} w-52`}
          >
            <option value="">{t("paperNone")}</option>
            {PAPER_PATTERNS.map((p) => (
              <option key={p} value={p}>
                {t(PAPER_LABEL[p])}
              </option>
            ))}
          </select>
          <span className="flex items-center gap-1.5 text-muted">
            {t("paperColor")}
            <ColorField label={t("paperColor")} value={paper.color} onChange={(color) => setPaper({ color: color ?? undefined })} />
          </span>
        </div>
      </section>

      <section>
        <p className="mb-1.5 text-xs font-medium text-muted">{t("stFigures")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={!!config.figures}
              onChange={(e) => set("figures", e.target.checked ? { label: t("figDefault") } : null)}
              className="size-4 accent-(--color-accent)"
            />
            {t("figNumbered")}
          </label>
          {config.figures && (
            <label className="flex items-center gap-1.5 text-muted">
              {t("figLabel")}
              <input
                value={config.figures.label}
                maxLength={40}
                onChange={(e) => set("figures", { label: e.target.value })}
                className="h-7 w-32 rounded-md bg-hover px-2 text-ink"
              />
            </label>
          )}
        </div>
      </section>

      <section>
        <p className="mb-1.5 text-xs font-medium text-muted">{t("stBands")}</p>
        <div className="flex flex-col gap-1.5">
          {band("header")}
          {band("footer")}
        </div>
        <p className="mt-1 text-xs text-faint">{t("stBandsHelp")}</p>
      </section>
    </div>
  );
}

/** Fenêtre des styles de texte : créer, modifier, supprimer, choisir celui par défaut. */
export function StylesDialog() {
  const t = useT();
  const styles = useStore((s) => s.styles);
  const opened = useStore((s) => s.stylesOpen);
  const close = () => useStore.setState({ stylesOpen: false });
  const [selected, setSelected] = useState<string | null>(() =>
    typeof opened === "string" ? opened : (styles[0]?.id ?? null),
  );
  const current = styles.find((s) => s.id === selected) ?? null;
  // Modifications en cours, enregistrées peu après la dernière frappe.
  const [draft, setDraft] = useState<{ id: string; name: string; config: StyleConfig } | null>(null);
  useEffect(() => {
    if (current && draft?.id !== current.id) setDraft({ id: current.id, name: current.name, config: current.config });
    if (!current) setDraft(null);
  }, [current?.id]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<(() => Promise<void>) | null>(null);
  const flush = async () => {
    clearTimeout(timer.current);
    const save = pending.current;
    pending.current = null;
    if (save) await save();
  };
  useEffect(() => () => void flush(), []);
  const edit = (patch: { name?: string; config?: StyleConfig }) => {
    if (!draft) return;
    const next = { ...draft, ...patch };
    setDraft(next);
    pending.current = async () => {
      await updateStyle(next.id, { name: next.name, config: next.config });
      await refresh();
    };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 300);
  };

  const create = async (preset: keyof typeof STYLE_PRESETS, from?: TextStyle) => {
    await flush();
    const name = from ? `${from.name}${t("copySuffix")}` : `${t("newStyleName")} ${styles.length + 1}`;
    const id = await createStyle(name, from ? from.config : STYLE_PRESETS[preset]);
    // Le tout premier style devient celui par défaut : c'est le plus souvent ce qu'on attend.
    if (styles.length === 0) await setDefaultStyle(id);
    await refresh();
    setSelected(id);
  };

  const remove = async (style: TextStyle) => {
    if (!(await confirmDialog({ message: t("confirmDeleteStyle"), confirmLabel: t("delete"), danger: true }))) return;
    pending.current = null;
    clearTimeout(timer.current);
    await deleteStyle(style.id);
    await refresh();
    setSelected(useStore.getState().styles[0]?.id ?? null);
  };

  return (
    <Modal
      label={t("textStyles")}
      onClose={close}
      position="center"
      className="flex h-[min(720px,90vh)] w-[min(980px,100%)] flex-col"
    >
      <div className="flex h-12 shrink-0 items-center gap-2 px-4 shadow-[inset_0_-1px_0_var(--color-line)]">
        <p className="flex-1 text-base font-semibold">{t("textStyles")}</p>
        <IconButton label={t("close")} onClick={close}>
          <X size={16} />
        </IconButton>
      </div>
      <div className="flex min-h-0 flex-1 max-md:flex-col">
        <div className="flex w-56 shrink-0 flex-col gap-0.5 overflow-y-auto p-2 shadow-[inset_-1px_0_0_var(--color-line)] max-md:max-h-40 max-md:w-full">
          {styles.map((s) => (
            <button
              key={s.id}
              onClick={async () => {
                await flush();
                setSelected(s.id);
              }}
              className={`flex h-8 items-center gap-2 rounded-md px-2 text-left ${
                s.id === selected ? "bg-active text-ink" : "text-muted hover:bg-hover"
              }`}
            >
              <span
                className="size-3 shrink-0 rounded-full"
                style={{ background: s.config.h1?.color ?? s.config.title?.color ?? "var(--color-line)" }}
              />
              <span className="flex-1 truncate">{s.id === draft?.id ? draft.name : s.name}</span>
              {!!s.is_default && <span className="text-xs text-faint">{t("styleDefaultBadge")}</span>}
            </button>
          ))}
          <p className="mt-3 px-2 pb-1 text-xs text-faint">{t("newStyle")}</p>
          {(Object.keys(STYLE_PRESETS) as (keyof typeof STYLE_PRESETS)[]).map((p) => (
            <button
              key={p}
              onClick={() => void create(p)}
              className="flex h-8 items-center gap-2 rounded-md px-2 text-left text-muted hover:bg-hover"
            >
              <Plus size={14} />
              {t(PRESET_LABEL[p])}
            </button>
          ))}
        </div>

        {current && draft ? (
          <div className="min-w-0 flex-1 overflow-y-auto p-4">
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={draft.name}
                aria-label={t("styleName")}
                onChange={(e) => edit({ name: e.target.value })}
                onBlur={() => void flush()}
                className="h-8 min-w-0 flex-1 rounded-md bg-hover px-2 text-base font-semibold"
              />
              <IconButton
                label={t("duplicate")}
                onClick={() => void create("blank", { ...current, config: draft.config, name: draft.name })}
              >
                <Copy size={15} />
              </IconButton>
              <IconButton label={t("deleteStyle")} onClick={() => void remove(current)}>
                <Trash2 size={15} />
              </IconButton>
            </div>
            <label className="mt-3 flex items-center gap-2">
              <input
                type="checkbox"
                checked={!!current.is_default}
                onChange={async (e) => {
                  await setDefaultStyle(e.target.checked ? current.id : null);
                  await refresh();
                }}
                className="size-4 accent-(--color-accent)"
              />
              {t("useAsDefault")}
            </label>
            <p className="mt-1 text-xs text-faint">{t("styleHelp")}</p>

            <div className="mt-4">
              {STYLE_ELEMENTS.map((el) => (
                <ElementRow
                  key={el}
                  el={el}
                  value={draft.config[el] ?? {}}
                  onChange={(next) => {
                    const config = { ...draft.config };
                    if (Object.keys(next).length) config[el] = next;
                    else delete config[el];
                    edit({ config });
                  }}
                />
              ))}
            </div>

            <StyleExtras config={draft.config} onChange={(config) => edit({ config })} />

            <p className="mb-2 mt-5 text-xs font-medium text-muted">{t("stylePreview")}</p>
            <Preview config={draft.config} />
          </div>
        ) : (
          <div className="grid flex-1 place-items-center p-6 text-center text-muted">
            <p className="max-w-sm">{t("noStyles")}</p>
          </div>
        )}
      </div>
    </Modal>
  );
}
