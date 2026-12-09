import { RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type * as Y from "yjs";
import { DOC_FONT_KEYS, DOC_FONTS } from "../editor/docFonts";
import {
  applyDocStyleChange,
  CODE_STYLES,
  DOC_THEMES,
  HEADING_LEVELS,
  INLINE_CODE_STYLES,
  resolveDocStyle,
  TABLE_BORDERS,
  TABLE_HEADERS,
  THEMES,
  type DocStyle,
  type DocTheme,
} from "../editor/docStyle";
import { BAND_VARIABLES } from "../export/printSettings";
import { useT, type Key } from "../i18n";
import { IconButton } from "./common";
import { Modal } from "./dialogs";

const FIELD = "h-8 min-w-0 rounded-md bg-hover px-2";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-5 first:mt-0">
      <p className="mb-2 text-xs font-medium text-muted">{title}</p>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid min-h-8 grid-cols-[9rem_1fr] items-center gap-2">
      <span className="truncate">{label}</span>
      <span className="flex min-w-0 items-center gap-2">{children}</span>
    </label>
  );
}

/** Nombre modifié au fil de la saisie, envoyé quand il est valide. */
function NumberInput({
  value,
  min,
  max,
  step,
  onChange,
}: {
  value: number | undefined;
  min: number;
  max: number;
  step: number;
  onChange: (v: number | null) => void;
}) {
  const [draft, setDraft] = useState(value === undefined ? "" : String(value));
  useEffect(() => setDraft(value === undefined ? "" : String(value)), [value]);
  return (
    <input
      type="number"
      className={`${FIELD} w-20`}
      min={min}
      max={max}
      step={step}
      value={draft}
      placeholder="—"
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value.replace(",", "."));
        if (e.target.value === "") onChange(null);
        else if (Number.isFinite(n) && n >= min && n <= max) onChange(n);
      }}
    />
  );
}

/** Couleur ; « Par défaut » retire celle que le document règle lui-même (`custom`). */
function ColorInput({
  value,
  custom,
  onChange,
}: {
  value: string | undefined;
  custom: boolean;
  onChange: (v: string | null) => void;
}) {
  const t = useT();
  return (
    <>
      <input
        type="color"
        className="h-8 w-10 cursor-pointer rounded-md bg-hover p-1"
        value={value ?? "#37352f"}
        onChange={(e) => onChange(e.target.value)}
      />
      {custom && (
        <button type="button" className="text-xs text-muted hover:underline" onClick={() => onChange(null)}>
          {t("dsDefault")}
        </button>
      )}
    </>
  );
}

function Choice<T extends string>({
  value,
  options,
  label,
  onChange,
  empty,
}: {
  value: T | undefined;
  options: readonly T[];
  label: (v: T) => string;
  onChange: (v: T | null) => void;
  empty?: string;
}) {
  return (
    <select
      className={`${FIELD} flex-1`}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value ? (e.target.value as T) : null)}
    >
      {empty !== undefined && <option value="">{empty}</option>}
      {options.map((o) => (
        <option key={o} value={o}>
          {label(o)}
        </option>
      ))}
    </select>
  );
}

const THEME_LABEL: Record<DocTheme, Key> = {
  nautila: "dsThemeNautila",
  "rapport-sobre": "dsThemeReport",
  moderne: "dsThemeModern",
};
const VARIABLE_LABEL: Record<(typeof BAND_VARIABLES)[number], Key> = {
  titre: "varTitle",
  chemin: "varPath",
  date: "varDate",
  page: "varPage",
  pages: "varPages",
};

/**
 * Fenêtre « Mise en forme du document » : thème, polices, couleurs, code, tableaux, en-tête et
 * pied de page. Tout est écrit dans le document de la page (carte `docstyle`), comme ce que
 * l'outil MCP update_page y met : la fenêtre et les IA voient et changent les mêmes valeurs.
 */
export function DocStyleDialog({
  doc,
  style,
  readOnly,
  onClose,
}: {
  doc: Y.Doc;
  style: DocStyle;
  readOnly: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const eff = resolveDocStyle(style);
  const theme = style.theme ?? "nautila";
  const set = (patch: Record<string, unknown>) => !readOnly && applyDocStyleChange(doc, { style: patch });
  const lastBand = useRef<{
    band: "header" | "footer";
    side: "left" | "center" | "right";
    el: HTMLInputElement;
  } | null>(null);
  const fontOptions = (kind: "text" | "code") =>
    DOC_FONT_KEYS.filter((k) =>
      kind === "code" ? DOC_FONTS[k].kind === "monospace" : DOC_FONTS[k].kind !== "monospace",
    );
  const bandRow = (band: "header" | "footer") => (
    <div className="grid grid-cols-3 gap-2">
      {(["left", "center", "right"] as const).map((side) => (
        <input
          key={side}
          className={`${FIELD} ${side === "center" ? "text-center" : side === "right" ? "text-right" : ""}`}
          value={eff[band]?.[side] ?? ""}
          placeholder={t(side === "left" ? "alignLeft" : side === "center" ? "alignCenter" : "alignRight")}
          disabled={readOnly}
          onFocus={(e) => (lastBand.current = { band, side, el: e.currentTarget })}
          onChange={(e) =>
            set({ [band]: { ...(eff[band] ?? { left: "", center: "", right: "" }), [side]: e.target.value } })
          }
        />
      ))}
    </div>
  );
  const insertVariable = (name: string) => {
    const f = lastBand.current ?? { band: "footer" as const, side: "center" as const, el: null };
    const current = eff[f.band]?.[f.side] ?? "";
    const at = f.el?.selectionStart ?? current.length;
    const next = `${current.slice(0, at)}{${name}}${current.slice(f.el?.selectionEnd ?? at)}`;
    set({ [f.band]: { ...(eff[f.band] ?? { left: "", center: "", right: "" }), [f.side]: next } });
  };

  return (
    <Modal label={t("docStyle")} onClose={onClose} className="w-[min(560px,100%)]">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <h2 className="flex-1 font-semibold">{t("docStyle")}</h2>
        <button
          type="button"
          className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted hover:bg-hover disabled:opacity-50"
          disabled={readOnly}
          onClick={() => applyDocStyleChange(doc, { theme: null, style: null })}
        >
          <RotateCcw size={13} />
          {t("dsReset")}
        </button>
        <IconButton label={t("close")} onClick={onClose}>
          <X size={16} />
        </IconButton>
      </div>
      <fieldset disabled={readOnly} className="max-h-[70vh] overflow-y-auto px-4 py-4 text-sm">
        <Section title={t("dsTheme")}>
          <div className="grid gap-2 sm:grid-cols-3">
            {DOC_THEMES.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={theme === k}
                className={`rounded-lg border p-2 text-left ${theme === k ? "border-(--color-accent) bg-(--color-accent)/5" : "border-line hover:bg-hover"}`}
                onClick={() => applyDocStyleChange(doc, { theme: k === "nautila" ? null : k })}
              >
                <span className="block font-medium">{t(THEME_LABEL[k])}</span>
                <span className="line-clamp-3 text-xs text-muted">{THEMES[k].description}</span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted">{t("dsThemeHint")}</p>
        </Section>

        <Section title={t("dsFonts")}>
          <div className="grid gap-1.5">
            {(["body", "headings", "code"] as const).map((role) => (
              <Row
                key={role}
                label={t(role === "body" ? "dsFontBody" : role === "headings" ? "dsFontHeadings" : "dsFontCode")}
              >
                <Choice
                  value={eff.fonts?.[role]}
                  options={fontOptions(role === "code" ? "code" : "text")}
                  label={(k) => `${DOC_FONTS[k].label} — ${DOC_FONTS[k].description}`}
                  empty={t("dsDefault")}
                  onChange={(v) => set({ fonts: { [role]: v } })}
                />
              </Row>
            ))}
          </div>
        </Section>

        <Section title={t("dsText")}>
          <div className="grid gap-1.5">
            <Row label={t("dsFontSize")}>
              <NumberInput value={eff.fontSize} min={6} max={24} step={0.5} onChange={(v) => set({ fontSize: v })} />
              <span className="text-muted">pt</span>
            </Row>
            <Row label={t("dsLineHeight")}>
              <NumberInput
                value={eff.lineHeight}
                min={0.8}
                max={3}
                step={0.05}
                onChange={(v) => set({ lineHeight: v })}
              />
            </Row>
            <Row label={t("dsParagraphSpacing")}>
              <NumberInput
                value={eff.paragraphSpacing}
                min={0}
                max={48}
                step={1}
                onChange={(v) => set({ paragraphSpacing: v })}
              />
              <span className="text-muted">pt</span>
            </Row>
            <Row label={t("dsAlign")}>
              <Choice
                value={eff.align}
                options={["left", "justify"] as const}
                label={(v) => t(v === "left" ? "dsAlignLeft" : "dsAlignJustify")}
                empty={t("dsDefault")}
                onChange={(v) => set({ align: v })}
              />
            </Row>
            <Row label={t("dsTextColor")}>
              <ColorInput
                value={eff.textColor}
                custom={style.textColor !== undefined}
                onChange={(v) => set({ textColor: v })}
              />
            </Row>
            <Row label={t("dsAccent")}>
              <ColorInput
                value={eff.accentColor}
                custom={style.accentColor !== undefined}
                onChange={(v) => set({ accentColor: v })}
              />
            </Row>
          </div>
        </Section>

        <Section title={t("dsHeadings")}>
          <div className="grid gap-1.5">
            {HEADING_LEVELS.map((level, i) => {
              const h = eff.headings?.[level] ?? {};
              return (
                <Row key={level} label={`${t("dsHeading")} ${i + 1}`}>
                  <NumberInput
                    value={h.size}
                    min={6}
                    max={48}
                    step={0.5}
                    onChange={(v) => set({ headings: { [level]: { size: v } } })}
                  />
                  <span className="text-muted">pt</span>
                  <ColorInput
                    value={h.color ?? eff.accentColor}
                    custom={style.headings?.[level]?.color !== undefined}
                    onChange={(v) => set({ headings: { [level]: { color: v } } })}
                  />
                </Row>
              );
            })}
          </div>
        </Section>

        <Section title={t("dsCode")}>
          <div className="grid gap-1.5">
            <Row label={t("dsInlineCode")}>
              <Choice
                value={eff.inlineCode}
                options={INLINE_CODE_STYLES}
                label={(v) => t(`dsCode_${v}` as Key)}
                onChange={(v) => set({ inlineCode: v })}
              />
            </Row>
            <Row label={t("dsCodeBlock")}>
              <Choice
                value={eff.codeBlock}
                options={CODE_STYLES}
                label={(v) => t(`dsCode_${v}` as Key)}
                onChange={(v) => set({ codeBlock: v })}
              />
            </Row>
            <label className="flex min-h-8 items-center gap-2">
              <input
                type="checkbox"
                className="size-4 accent-(--color-accent)"
                checked={eff.codeHighlight ?? true}
                onChange={(e) => set({ codeHighlight: e.target.checked })}
              />
              {t("dsCodeHighlight")}
            </label>
          </div>
        </Section>

        <Section title={t("dsTables")}>
          <div className="grid gap-1.5">
            <Row label={t("dsTableBorders")}>
              <Choice
                value={eff.table?.borders}
                options={TABLE_BORDERS}
                label={(v) => t(`dsBorders_${v}` as Key)}
                onChange={(v) => set({ table: { borders: v } })}
              />
            </Row>
            <Row label={t("dsTableHeader")}>
              <Choice
                value={eff.table?.header}
                options={TABLE_HEADERS}
                label={(v) => t(`dsHeader_${v}` as Key)}
                onChange={(v) => set({ table: { header: v } })}
              />
            </Row>
            <label className="flex min-h-8 items-center gap-2">
              <input
                type="checkbox"
                className="size-4 accent-(--color-accent)"
                checked={!!eff.table?.stripes}
                onChange={(e) => set({ table: { stripes: e.target.checked } })}
              />
              {t("dsTableStripes")}
            </label>
          </div>
        </Section>

        <Section title={t("dsBands")}>
          <p className="mb-1 text-xs text-muted">{t("printHeader")}</p>
          {bandRow("header")}
          <p className="mb-1 mt-2 text-xs text-muted">{t("printFooter")}</p>
          {bandRow("footer")}
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-muted">{t("printVariables")}</span>
            {BAND_VARIABLES.map((v) => (
              <button
                key={v}
                type="button"
                className="rounded-md bg-hover px-1.5 py-0.5 hover:bg-active"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insertVariable(v)}
              >
                {t(VARIABLE_LABEL[v])}
              </button>
            ))}
          </div>
          <label className="mt-2 flex min-h-8 items-center gap-2">
            <input
              type="checkbox"
              className="size-4 accent-(--color-accent)"
              checked={!!eff.bandsOnCover}
              onChange={(e) => set({ bandsOnCover: e.target.checked })}
            />
            {t("dsBandsOnCover")}
          </label>
        </Section>
      </fieldset>
    </Modal>
  );
}
