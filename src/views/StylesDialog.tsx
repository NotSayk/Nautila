import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  CaseUpper,
  Copy,
  Download,
  Hash,
  Italic,
  MoreHorizontal,
  Plus,
  Trash2,
  Underline,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  createStyle,
  deleteStyle,
  NUMBER_FORMATS,
  PAPER_PATTERNS,
  PREVIEW_SELECTORS,
  setDefaultStyle,
  STYLE_FONTS,
  STYLE_PRESETS,
  styleCss,
  stylesFromFile,
  stylesToFile,
  TEXT_ALIGNS,
  updateStyle,
  type ElementStyle,
  type NumberFormat,
  type PaperPattern,
  type StyleConfig,
  type StyleElement,
  type TextAlign,
  type TextStyle,
} from "../data/styles";
import { FONT_LABEL } from "../editor/textStyles";
import { useT, type Key } from "../i18n";
import { useStore } from "../store";
import { IconButton } from "./common";
import { download } from "../data/backup";
import { confirmDialog, Modal, notify } from "./dialogs";

/** Nom de fichier lisible et sûr pour un style exporté. */
const styleFileName = (name: string) =>
  `${name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim().slice(0, 60) || "styles"}.nautila-styles.json`;

const ELEMENT_LABEL: Record<StyleElement, Key> = {
  title: "elTitle",
  h1: "elH1",
  h2: "elH2",
  h3: "elH3",
  body: "elBody",
  quote: "elQuote",
  toc: "elToc",
  caption: "elCaption",
  band: "elBand",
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
const ALIGN_ICON = { left: AlignLeft, center: AlignCenter, right: AlignRight } as const;

const PRESET_LABEL: Record<keyof typeof STYLE_PRESETS, Key> = {
  colorful: "presetColorful",
  elegant: "presetElegant",
  notebook: "presetNotebook",
  blank: "presetBlank",
};

const refresh = () => useStore.getState().refreshPages();

/**
 * Colonnes communes à toutes les lignes de réglages (et à leur en-tête) : partie du texte, couleur,
 * fond, police, taille, mise en forme, options propres à la partie. Toujours les mêmes largeurs,
 * pour que les réglages restent alignés d'une ligne et d'une section à l'autre.
 */
const ROW = "grid grid-cols-[7.5rem_2.75rem_2.75rem_minmax(7rem,1fr)_4.25rem_7.5rem_5.75rem] items-center gap-x-2";

/** Couleur facultative : pastille cliquable, petite croix pour l'effacer (sans changer la largeur). */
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
    <span className="relative size-7 justify-self-center">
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
          className="absolute -right-1.5 -top-1.5 grid size-4 place-items-center rounded-full bg-bg text-faint shadow-[0_0_0_1px_var(--color-line)] hover:text-ink"
        >
          <X size={10} />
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

/** Case vide d'une colonne qui ne s'applique pas à cette partie du texte. */
const NotApplicable = () => <span aria-hidden className="text-center text-faint">–</span>;

/** En-tête des colonnes d'une section de réglages. */
function RowHeader() {
  const t = useT();
  return (
    <div className={`${ROW} pb-1 text-[11px] text-faint`}>
      <span />
      <span className="truncate text-center">{t("stColorShort")}</span>
      <span className="truncate text-center">{t("stBackgroundShort")}</span>
      <span>{t("stFont")}</span>
      <span>{t("stSize")}</span>
      <span>{t("stFormat")}</span>
      <span>{t("stOptions")}</span>
    </div>
  );
}

/** Pour le sommaire, soulignement, pointillés et numéros sont présents tant qu'on ne les retire pas. */
const onByDefault = (el: StyleElement, key: keyof ElementStyle) =>
  el === "toc" && (key === "underline" || key === "leaders" || key === "pages");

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
      if (next[k] === null || next[k] === undefined || (next[k] === false && !onByDefault(el, k))) delete next[k];
    onChange(next);
  };
  /** Bascule d'une option : celles présentes par défaut s'enregistrent seulement quand on les retire. */
  const flip = (key: "bold" | "italic" | "underline" | "uppercase" | "leaders" | "pages") =>
    onByDefault(el, key) ? set({ [key]: value[key] === false ? undefined : false }) : set({ [key]: !value[key] });
  const isOn = (key: "underline" | "leaders" | "pages") => (onByDefault(el, key) ? value[key] !== false : !!value[key]);
  const background = el !== "body" && el !== "band";
  return (
    <div className={`${ROW} py-1.5 shadow-[inset_0_-1px_0_var(--color-line)]`}>
      <span className="truncate font-medium" title={t(ELEMENT_LABEL[el])}>
        {t(ELEMENT_LABEL[el])}
      </span>
      <ColorField label={t("stColor")} value={value.color} onChange={(color) => set({ color })} />
      {background ? (
        <ColorField label={t("stBackground")} value={value.background} onChange={(background) => set({ background })} />
      ) : (
        <NotApplicable />
      )}
      <select
        aria-label={t("stFont")}
        title={t("stFont")}
        value={value.font ?? ""}
        onChange={(e) => set({ font: e.target.value || null })}
        className="h-7 min-w-0 rounded-md bg-hover px-1.5"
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
        placeholder="auto"
        value={value.size ?? ""}
        onChange={(e) => set({ size: e.target.value ? Number(e.target.value) : null })}
        className="h-7 min-w-0 rounded-md bg-hover px-1.5 tabular-nums placeholder:text-faint"
      />
      <span className="flex gap-0.5">
        <Toggle label={t("stBold")} on={value.bold} onClick={() => flip("bold")}>
          <Bold size={14} />
        </Toggle>
        <Toggle label={t("stItalic")} on={value.italic} onClick={() => flip("italic")}>
          <Italic size={14} />
        </Toggle>
        <Toggle label={t("stUnderline")} on={isOn("underline")} onClick={() => flip("underline")}>
          <Underline size={14} />
        </Toggle>
        <Toggle label={t("stUppercase")} on={value.uppercase} onClick={() => flip("uppercase")}>
          <CaseUpper size={14} />
        </Toggle>
      </span>
      {el === "caption" ? (
        <span className="flex gap-0.5" role="group" aria-label={t("stAlign")}>
          {TEXT_ALIGNS.map((a: TextAlign) => {
            const Icon = ALIGN_ICON[a];
            return (
              <Toggle
                key={a}
                label={t(SIDE_LABEL[a])}
                on={(value.align ?? "left") === a}
                onClick={() => set({ align: a === "left" ? null : a })}
              >
                <Icon size={14} />
              </Toggle>
            );
          })}
        </span>
      ) : el === "toc" ? (
        <span className="flex gap-0.5">
          <Toggle label={t("stTocLeaders")} on={isOn("leaders")} onClick={() => flip("leaders")}>
            <MoreHorizontal size={14} />
          </Toggle>
          <Toggle label={t("stTocPages")} on={isOn("pages")} onClick={() => flip("pages")}>
            <Hash size={14} />
          </Toggle>
        </span>
      ) : (
        <span />
      )}
    </div>
  );
}

function Preview({ config }: { config: StyleConfig }) {
  const t = useT();
  const css = styleCss(config, ".style-preview", PREVIEW_SELECTORS);
  const tocEntry = (level: 1 | 2, label: string, page: number) => (
    <span data-level={level} style={{ paddingLeft: (level - 1) * 20 }}>
      <span className="toc-text">{label}</span>
      <span className="toc-leader" />
      <span className="toc-page">{page}</span>
    </span>
  );
  return (
    <div className="style-preview rounded-lg bg-bg shadow-[inset_0_0_0_1px_var(--color-line)]">
      <style>{css}</style>
      <div className="sp-body leading-normal">
        <div className="sp-band flex justify-between px-4 pt-2 text-[8.5pt] leading-none text-faint">
          <span>{t("previewTitle")}</span>
          <span>1</span>
        </div>
        <div className="p-4 pt-3">
          <p className="sp-title text-[28px] font-bold leading-tight">{t("previewTitle")}</p>
          <div className="sp-toc mt-2 flex flex-col text-[0.9em] text-muted">
            {tocEntry(1, t("elH1"), 1)}
            {tocEntry(2, t("elH2"), 2)}
          </div>
          {/* Table des figures : présentée comme le sommaire, numérotée comme la légende de l'image. */}
          <div className="sp-toc mt-1.5 flex flex-col text-[0.9em] text-muted" aria-label={t("figureList")}>
            <span data-figure="">
              <span className="toc-text">{t("previewCaption")}</span>
              <span className="toc-leader" />
              <span className="toc-page">2</span>
            </span>
          </div>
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
          <div className="mt-3 flex flex-col">
            <div className="h-12 w-24 self-center rounded bg-[linear-gradient(135deg,#bfdbfe,#c4b5fd)]" />
            <p className="sp-caption mt-1 text-[0.875em] text-muted">{t("previewCaption")}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

const SELECT = "h-7 rounded-md bg-hover px-1.5";

/** Titre d'une section de réglages. */
function SectionTitle({ children }: { children: React.ReactNode }) {
  return <p className="mb-1 mt-6 text-xs font-semibold uppercase tracking-wide text-muted first:mt-0">{children}</p>;
}

/** Réglages d'un style, par sections : texte, sommaire, légendes, en-tête et pied de page, page. */
function StyleSettings({ config, onChange }: { config: StyleConfig; onChange: (next: StyleConfig) => void }) {
  const t = useT();
  const numbering = config.numbering ?? {};
  const set = <K extends keyof StyleConfig>(key: K, value: StyleConfig[K] | null) => {
    const next = { ...config };
    if (value === null || (typeof value === "object" && Object.keys(value).length === 0)) delete next[key];
    else next[key] = value;
    onChange(next);
  };
  const row = (el: StyleElement) => (
    <ElementRow key={el} el={el} value={config[el] ?? {}} onChange={(next) => set(el, next)} />
  );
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
      <div className="grid grid-cols-[7.5rem_1fr_1fr_1fr] items-center gap-x-2">
        <span className="text-muted">{t(key === "header" ? "printHeader" : "printFooter")}</span>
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
    <div className="overflow-x-auto">
      <div className="min-w-[620px]">
        <SectionTitle>{t("stText")}</SectionTitle>
        <RowHeader />
        {(["title", "h1", "h2", "h3", "body", "quote"] as const).map(row)}
        <div className={`${ROW} mt-2`}>
          <span className="text-muted">{t("stNumbering")}</span>
          <div className="col-span-6 flex flex-wrap items-center gap-x-3 gap-y-1.5">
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
        </div>

        <SectionTitle>{t("elToc")}</SectionTitle>
        <RowHeader />
        {row("toc")}
        <p className="mt-1 text-xs text-faint">{t("stTocHelp")}</p>

        <SectionTitle>{t("stFigures")}</SectionTitle>
        <RowHeader />
        {row("caption")}
        <div className={`${ROW} mt-2`}>
          <span className="text-muted">{t("figNumbered")}</span>
          <div className="col-span-6 flex flex-wrap items-center gap-3">
            <input
              type="checkbox"
              aria-label={t("figNumbered")}
              checked={!!config.figures}
              onChange={(e) => set("figures", e.target.checked ? { label: t("figDefault") } : null)}
              className="size-4 accent-(--color-accent)"
            />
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
        </div>

        <SectionTitle>{t("stBands")}</SectionTitle>
        <RowHeader />
        {row("band")}
        <div className="mt-2 flex flex-col gap-1.5">
          {band("header")}
          {band("footer")}
        </div>
        <p className="mt-1 text-xs text-faint">{t("stBandsHelp")}</p>

        <SectionTitle>{t("stPaper")}</SectionTitle>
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
      </div>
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

  /** Partage : un fichier .json qu'un autre utilisateur de Nautila importe dans sa fenêtre des styles. */
  const exportStyles = async (list: { name: string; config: StyleConfig }[], name: string) => {
    await flush();
    download(styleFileName(name), stylesToFile(list), "application/json");
  };
  const fileInput = useRef<HTMLInputElement>(null);
  const importStyles = async (file: File) => {
    let found: { name: string; config: StyleConfig }[];
    try {
      found = stylesFromFile(await file.text());
    } catch {
      notify(t("styleImportInvalid"));
      return;
    }
    if (!found.length) return notify(t("styleImportInvalid"));
    await flush();
    const taken = new Set(useStore.getState().styles.map((s) => s.name));
    let first: string | null = null;
    for (const s of found) {
      // Un style du même nom est gardé : l'importé prend un nom distinct.
      let name = s.name;
      for (let n = 2; taken.has(name); n++) name = `${s.name} (${n})`;
      taken.add(name);
      const id = await createStyle(name, s.config);
      first ??= id;
    }
    await refresh();
    if (first) setSelected(first);
    notify(t("styleImported").replace("{n}", String(found.length)));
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
      className="flex h-[min(800px,92vh)] w-[min(1240px,100%)] flex-col"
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
          <p className="mt-3 px-2 pb-1 text-xs text-faint">{t("styleShare")}</p>
          <button
            onClick={() => fileInput.current?.click()}
            className="flex h-8 items-center gap-2 rounded-md px-2 text-left text-muted hover:bg-hover"
          >
            <Upload size={14} />
            {t("styleImport")}
          </button>
          {styles.length > 1 && (
            <button
              onClick={() =>
                void exportStyles(
                  styles.map((s) => (s.id === draft?.id ? { name: draft.name, config: draft.config } : s)),
                  t("textStyles"),
                )
              }
              className="flex h-8 items-center gap-2 rounded-md px-2 text-left text-muted hover:bg-hover"
            >
              <Download size={14} />
              {t("styleExportAll")}
            </button>
          )}
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void importStyles(file);
            }}
          />
        </div>

        {current && draft ? (
          <div key={current.id} className="nt-fade min-w-0 flex-1 overflow-y-auto p-4">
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
              <IconButton
                label={t("styleExport")}
                onClick={() => void exportStyles([{ name: draft.name, config: draft.config }], draft.name)}
              >
                <Download size={15} />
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

            <div className="mt-5 flex gap-6 max-lg:flex-col">
              <div className="min-w-0 flex-1">
                <StyleSettings config={draft.config} onChange={(config) => edit({ config })} />
              </div>
              <aside className="shrink-0 lg:sticky lg:top-0 lg:w-72 lg:self-start">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{t("stylePreview")}</p>
                <Preview config={draft.config} />
              </aside>
            </div>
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
