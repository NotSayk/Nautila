import { Printer, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  BAND_VARIABLES,
  bandPreview,
  cachedPrintSettings,
  DEFAULT_PRINT,
  loadPrintSettings,
  MARGIN_PRESETS,
  PAPER_FORMATS,
  savePrintSettings,
  type Band,
  type BandContext,
  type Margins,
  type PaperFormat,
  type PrintSettings,
} from "../export/printSettings";
import { useT, type Key } from "../i18n";
import { IconButton } from "./common";
import { Modal } from "./dialogs";

const FORMAT_LABEL: Record<PaperFormat, string> = {
  A4: "A4 (210 × 297 mm)",
  A5: "A5 (148 × 210 mm)",
  A3: "A3 (297 × 420 mm)",
  letter: "Letter (8,5 × 11 in)",
  legal: "Legal (8,5 × 14 in)",
};
const MARGIN_LABEL: Record<keyof typeof MARGIN_PRESETS, Key> = {
  normal: "marginNormal",
  narrow: "marginNarrow",
  wide: "marginWide",
};
const VARIABLE_LABEL: Record<(typeof BAND_VARIABLES)[number], Key> = {
  titre: "varTitle",
  chemin: "varPath",
  date: "varDate",
  page: "varPage",
  pages: "varPages",
};

const sameMargins = (a: Margins, b: Margins) =>
  a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-4 first:mt-0">
      <p className="mb-1.5 text-xs font-medium text-muted">{title}</p>
      {children}
    </section>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-7 items-center gap-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 accent-(--color-accent)"
      />
      {label}
    </label>
  );
}

const FIELD = "h-8 min-w-0 rounded-md bg-hover px-2";

/** Aperçu schématique d'une page : format, marges, en-tête et pied de page. */
function SheetPreview({ s, ctx, title }: { s: PrintSettings; ctx: BandContext; title: string }) {
  const [w0, h0] = PAPER_FORMATS[s.format];
  const [w, h] = s.orientation === "portrait" ? [w0, h0] : [h0, w0];
  // Échelle : deux feuilles tiennent dans le panneau, côte à côte en portrait, l'une sous l'autre en paysage.
  const landscape = s.orientation === "landscape";
  const k = landscape ? Math.min(280 / w, 160 / h) : Math.min(136 / w, 300 / h);
  const m = s.margins;
  const band = (b: Band, page: number) =>
    (["left", "center", "right"] as const).map((side) => (
      <span
        key={side}
        className={`min-w-0 flex-1 truncate ${side === "center" ? "text-center" : side === "right" ? "text-right" : ""}`}
      >
        {bandPreview(b[side], ctx, page)}
      </span>
    ));
  const sheet = (page: number) => {
    const showBands = page > 1 || s.bandsOnFirstPage;
    return (
      <div
        key={page}
        className="relative shrink-0 overflow-hidden bg-white text-[#37352f] shadow-[0_1px_4px_rgba(0,0,0,0.25)]"
        style={{ width: w * k, height: h * k }}
      >
        {/* Zone de contenu */}
        <div
          className="absolute outline-1 outline-dashed outline-[#2383e2]/40"
          style={{ top: m.top * k, right: m.right * k, bottom: m.bottom * k, left: m.left * k }}
        >
          {page === 1 && s.showCover && <div className="mb-1 h-[12%] rounded-sm bg-[#e9e5e3]" />}
          {page === 1 && s.showTitle && <p className="mb-1 truncate text-[11px] font-bold leading-tight">{title}</p>}
          {Array.from({ length: 14 }, (_, i) => (
            <div
              key={i}
              className="mb-[5px] h-[3px] rounded-full bg-[#d9d8d5]"
              style={{ width: `${[100, 92, 97, 60, 100, 85, 94, 40, 100, 96, 88, 70, 100, 55][i]}%` }}
            />
          ))}
        </div>
        {showBands && (
          <>
            <div
              className="absolute flex items-end gap-1 text-[6.5px] leading-none text-[#787774]"
              style={{ left: m.left * k, right: m.right * k, top: 0, height: m.top * k, paddingBottom: 3 }}
            >
              {band(s.header, page)}
            </div>
            <div
              className="absolute flex items-start gap-1 text-[6.5px] leading-none text-[#787774]"
              style={{ left: m.left * k, right: m.right * k, bottom: 0, height: m.bottom * k, paddingTop: 3 }}
            >
              {band(s.footer, page)}
            </div>
          </>
        )}
      </div>
    );
  };
  return (
    <div className={`flex items-center justify-center gap-3 ${landscape ? "flex-col" : ""}`}>{[1, 2].map(sheet)}</div>
  );
}

/** Fenêtre « Imprimer ou enregistrer en PDF » : réglages mémorisés, puis impression. */
export function PrintDialog({
  ctx,
  title,
  hasStyle,
  forced,
  onSheetOrientation,
  onEditStyle,
  onClose,
  onPrint,
}: {
  ctx: BandContext;
  title: string;
  /** La page a un style de texte (l'option correspondante n'est montrée que dans ce cas). */
  hasStyle: boolean;
  /**
   * Réglages imposés par la page : format et orientation d'une feuille A4, en-tête et pied de page
   * de son style. Ils sont montrés sans pouvoir être changés ici, et ne sont pas enregistrés.
   */
  forced?: { paper?: Pick<PrintSettings, "format" | "orientation">; bands?: Pick<PrintSettings, "header" | "footer"> };
  /** Feuille A4 : l'orientation choisie ici devient celle des feuilles de la page. */
  onSheetOrientation?: (orientation: PrintSettings["orientation"]) => void;
  /** En-tête et pied venus du style : ouvre ce style pour les modifier. */
  onEditStyle?: () => void;
  onClose: () => void;
  onPrint: (settings: PrintSettings) => Promise<void>;
}) {
  const t = useT();
  const [s, setS] = useState<PrintSettings>(cachedPrintSettings);
  const [busy, setBusy] = useState(false);
  // Dernier champ d'en-tête ou de pied de page utilisé : les variables s'y insèrent.
  const lastField = useRef<{ band: "header" | "footer"; side: keyof Band; el: HTMLInputElement } | null>(null);

  // Les réglages enregistrés (synchronisés) arrivent de la base, sauf si on a déjà commencé à les modifier.
  const edited = useRef(false);
  useEffect(() => {
    let live = true;
    loadPrintSettings().then(
      (stored) => live && !edited.current && setS(stored),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  // Enregistrement groupé pendant la saisie, et forcé à la fermeture de la fenêtre.
  const pending = useRef<PrintSettings | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flush = () => {
    clearTimeout(timer.current);
    const next = pending.current;
    pending.current = null;
    if (next) void savePrintSettings(next).catch(() => undefined);
  };
  useEffect(() => flush, []);

  const update = (patch: Partial<PrintSettings>) => {
    edited.current = true;
    setS((prev) => {
      const next = { ...prev, ...patch };
      pending.current = next;
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, 500);
      return next;
    });
  };
  /** Réglages effectifs : ceux enregistrés, sauf ce que la page impose. */
  const eff: PrintSettings = { ...s, ...forced?.paper, ...forced?.bands };
  const setBand = (band: "header" | "footer", side: keyof Band, value: string) =>
    update({ [band]: { ...s[band], [side]: value } });

  const insertVariable = (name: string) => {
    const field = lastField.current ?? {
      band: "footer" as const,
      side: "right" as const,
      el: null as unknown as HTMLInputElement,
    };
    const token = `{${name}}`;
    const current = s[field.band][field.side];
    const el = field.el?.isConnected ? field.el : null;
    const at = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? at;
    setBand(field.band, field.side, current.slice(0, at) + token + current.slice(end));
    if (el)
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(at + token.length, at + token.length);
      });
  };

  const preset = (Object.keys(MARGIN_PRESETS) as (keyof typeof MARGIN_PRESETS)[]).find((p) =>
    sameMargins(MARGIN_PRESETS[p], s.margins),
  );

  const bandRow = (band: "header" | "footer") => (
    <div className="grid grid-cols-3 gap-1.5">
      {(["left", "center", "right"] as const).map((side) => (
        <input
          key={side}
          value={eff[band][side]}
          disabled={!!forced?.bands}
          aria-label={`${t(band === "header" ? "printHeader" : "printFooter")} – ${t(
            side === "left" ? "alignLeft" : side === "center" ? "alignCenter" : "alignRight",
          )}`}
          placeholder={t(side === "left" ? "alignLeft" : side === "center" ? "alignCenter" : "alignRight")}
          onFocus={(e) => (lastField.current = { band, side, el: e.currentTarget })}
          onChange={(e) => setBand(band, side, e.target.value)}
          className={`${FIELD} placeholder:text-faint disabled:opacity-60 ${side === "center" ? "text-center" : side === "right" ? "text-right" : ""}`}
        />
      ))}
    </div>
  );

  const print = async () => {
    setBusy(true);
    try {
      pending.current = s;
      flush();
      onClose();
      await onPrint(eff);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      label={t("printTitle")}
      onClose={onClose}
      position="center"
      className="flex max-h-[92vh] w-[min(940px,100%)] flex-col"
    >
      <div className="flex h-12 shrink-0 items-center gap-2 px-4 shadow-[inset_0_-1px_0_var(--color-line)]">
        <p className="flex-1 text-base font-semibold">{t("printTitle")}</p>
        <IconButton label={t("close")} onClick={onClose}>
          <X size={16} />
        </IconButton>
      </div>

      <div className="flex min-h-0 flex-1 max-md:flex-col">
        <div className="min-w-0 flex-1 overflow-y-auto p-4">
          <Section title={t("printPaper")}>
            <div className="flex flex-wrap gap-2">
              {forced?.paper ? (
                // Feuille A4 : le format est celui de la page, il n'y a rien à choisir.
                <span className={`${FIELD} flex w-48 items-center text-muted`}>{FORMAT_LABEL[eff.format]}</span>
              ) : (
                <select
                  aria-label={t("printFormat")}
                  value={eff.format}
                  onChange={(e) => update({ format: e.target.value as PaperFormat })}
                  className={`${FIELD} w-48`}
                >
                  {(Object.keys(PAPER_FORMATS) as PaperFormat[]).map((f) => (
                    <option key={f} value={f}>
                      {FORMAT_LABEL[f]}
                    </option>
                  ))}
                </select>
              )}
              <div role="radiogroup" aria-label={t("printOrientation")} className="flex rounded-md bg-hover p-0.5">
                {(["portrait", "landscape"] as const).map((o) => (
                  <button
                    key={o}
                    role="radio"
                    aria-checked={eff.orientation === o}
                    disabled={!!forced?.paper && !onSheetOrientation}
                    onClick={() =>
                      forced?.paper ? eff.orientation !== o && onSheetOrientation?.(o) : update({ orientation: o })
                    }
                    className={`h-7 rounded px-3 disabled:opacity-60 ${eff.orientation === o ? "bg-pop text-ink shadow-pop" : "text-muted hover:text-ink"}`}
                  >
                    {t(o === "portrait" ? "portrait" : "landscape")}
                  </button>
                ))}
              </div>
            </div>
          </Section>

          <Section title={`${t("printMargins")} (mm)`}>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={t("printMargins")}
                value={preset ?? "custom"}
                onChange={(e) => {
                  const p = e.target.value as keyof typeof MARGIN_PRESETS | "custom";
                  if (p !== "custom") update({ margins: { ...MARGIN_PRESETS[p] } });
                }}
                className={`${FIELD} w-36`}
              >
                {(Object.keys(MARGIN_PRESETS) as (keyof typeof MARGIN_PRESETS)[]).map((p) => (
                  <option key={p} value={p}>
                    {t(MARGIN_LABEL[p])}
                  </option>
                ))}
                <option value="custom">{t("marginCustom")}</option>
              </select>
              {(["top", "right", "bottom", "left"] as const).map((side) => (
                <label key={side} className="flex items-center gap-1 text-muted">
                  {t(`margin${side[0].toUpperCase()}${side.slice(1)}` as Key)}
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={s.margins[side]}
                    onChange={(e) =>
                      update({
                        margins: { ...s.margins, [side]: Math.min(60, Math.max(0, Number(e.target.value) || 0)) },
                      })
                    }
                    className={`${FIELD} w-14 px-1.5 tabular-nums text-ink`}
                  />
                </label>
              ))}
            </div>
          </Section>

          {forced?.paper && <p className="mt-1.5 text-xs text-faint">{t("printSheetForced")}</p>}
          <Section title={t("printHeader")}>{bandRow("header")}</Section>
          <Section title={t("printFooter")}>{bandRow("footer")}</Section>
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <span className="mr-1 text-xs text-faint">{t("printVariables")}</span>
            {BAND_VARIABLES.map((v) => (
              <button
                key={v}
                title={t(VARIABLE_LABEL[v])}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insertVariable(v)}
                className="h-6 rounded bg-hover px-1.5 font-mono text-xs text-muted hover:bg-active hover:text-ink"
              >
                {`{${v}}`}
              </button>
            ))}
          </div>
          {forced?.bands && (
            <p className="mt-1.5 text-xs text-faint">
              {t("printBandsForced")}
              {onEditStyle && (
                <>
                  {" "}
                  <button onClick={onEditStyle} className="font-medium text-accent hover:underline">
                    {t("printEditStyle")}
                  </button>
                </>
              )}
            </p>
          )}
          {/firefox/i.test(navigator.userAgent) && (
            <p className="mt-1.5 rounded-md bg-hover px-2 py-1.5 text-xs text-muted">{t("printFirefoxBands")}</p>
          )}
          <div className="mt-1">
            <Check
              label={t("bandsOnFirstPage")}
              checked={s.bandsOnFirstPage}
              onChange={(v) => update({ bandsOnFirstPage: v })}
            />
          </div>

          <Section title={t("printText")}>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-muted">
                {t("printFontSize")}
                <input
                  type="number"
                  min={6}
                  max={24}
                  step={0.5}
                  placeholder="11,5"
                  value={s.fontSize ?? ""}
                  onChange={(e) => update({ fontSize: e.target.value ? Number(e.target.value) : null })}
                  className={`${FIELD} w-16 px-1.5 tabular-nums text-ink placeholder:text-faint`}
                />
                pt
              </label>
            </div>
            {hasStyle && (
              <Check label={t("printApplyStyle")} checked={s.applyStyle} onChange={(v) => update({ applyStyle: v })} />
            )}
            <Check label={t("printBreakH1")} checked={s.breakBeforeH1} onChange={(v) => update({ breakBeforeH1: v })} />
          </Section>

          <Section title={t("printContent")}>
            <div className="grid grid-cols-2 gap-x-4">
              <Check label={t("printShowTitle")} checked={s.showTitle} onChange={(v) => update({ showTitle: v })} />
              <Check label={t("printShowIcon")} checked={s.showIcon} onChange={(v) => update({ showIcon: v })} />
              <Check label={t("printShowCover")} checked={s.showCover} onChange={(v) => update({ showCover: v })} />
              <Check label={t("printShowTags")} checked={s.showTags} onChange={(v) => update({ showTags: v })} />
              <Check
                label={t("printBackgrounds")}
                checked={s.backgrounds}
                onChange={(v) => update({ backgrounds: v })}
              />
            </div>
          </Section>
        </div>

        <div className="flex w-[330px] shrink-0 flex-col gap-3 bg-panel p-4 max-md:w-full">
          <p className="text-xs font-medium text-muted">{t("stylePreview")}</p>
          <div className="grid min-h-0 flex-1 place-items-center overflow-hidden">
            <SheetPreview s={eff} ctx={ctx} title={title} />
          </div>
          <p className="text-xs leading-relaxed text-faint">{t("printHint")}</p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 px-4 py-3 shadow-[inset_0_1px_0_var(--color-line)]">
        <button
          onClick={() => update(structuredClone(DEFAULT_PRINT))}
          className="flex h-8 items-center gap-1.5 rounded-md px-2.5 text-muted hover:bg-hover"
        >
          <RotateCcw size={14} />
          {t("printReset")}
        </button>
        <span className="flex-1" />
        <button onClick={onClose} className="h-8 rounded-md px-3 hover:bg-hover">
          {t("cancel")}
        </button>
        <button
          autoFocus
          disabled={busy}
          onClick={() => void print()}
          className="flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 font-medium text-white hover:brightness-95 disabled:opacity-60"
        >
          <Printer size={15} />
          {t("printAction")}
        </button>
      </div>
    </Modal>
  );
}
