import { Ban } from "lucide-react";
import { useState } from "react";
import type { PageMeta, PagePatch } from "../data/pages";
import { useT } from "../i18n";
import { Popover } from "./common";
import { EmojiGrid } from "./EmojiPicker";
import { GLYPHS, ICON_COLORS, validColor } from "./icons";

type IconPage = Pick<PageMeta, "icon" | "icon_glyph" | "icon_color" | "kind">;

/**
 * Choix de l'icône d'une page : une icône dessinée dans la couleur voulue (onglet « Icônes »),
 * ou un emoji. `onChange` reçoit les champs à enregistrer.
 */
export function IconPicker({
  anchor,
  page,
  onClose,
  onChange,
}: {
  anchor: DOMRect;
  page: IconPage;
  onClose: () => void;
  onChange: (patch: Pick<PagePatch, "icon" | "icon_glyph" | "icon_color">) => void;
}) {
  const t = useT();
  const [tab, setTab] = useState<"icons" | "emoji">(page.icon ? "emoji" : "icons");
  const color = validColor(page.icon_color);
  const hasIcon = !!(page.icon || page.icon_glyph || page.icon_color);
  const remove = () => {
    onClose();
    onChange({ icon: null, icon_glyph: null, icon_color: null });
  };

  return (
    <Popover anchor={anchor} onClose={onClose} width={344}>
      <div role="tablist" className="flex gap-1 px-1 pt-1 shadow-[inset_0_-1px_0_var(--color-line)]">
        {(["icons", "emoji"] as const).map((key) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`-mb-px h-8 rounded-t px-2.5 font-medium ${
              tab === key ? "text-ink shadow-[inset_0_-2px_0_var(--color-ink)]" : "text-muted hover:text-ink"
            }`}
          >
            {t(key === "icons" ? "iconsTab" : "emojiTab")}
          </button>
        ))}
        <span className="flex-1" />
        {hasIcon && (
          <button className="my-0.5 h-7 rounded px-2 text-muted hover:bg-hover" onClick={remove}>
            {t("removeIcon")}
          </button>
        )}
      </div>

      {tab === "emoji" ? (
        <EmojiGrid
          onPick={(emoji) => {
            onClose();
            onChange({ icon: emoji });
          }}
        />
      ) : (
        <div className="p-1">
          <p className="px-1 pb-1 pt-2 text-xs text-faint">{t("iconColor")}</p>
          <div className="flex flex-wrap gap-1 px-1">
            <button
              title={t("defaultColor")}
              aria-label={t("defaultColor")}
              aria-pressed={!color}
              onClick={() => onChange({ icon: null, icon_color: null })}
              className={`grid size-6 place-items-center rounded-full text-muted shadow-[inset_0_0_0_1px_var(--color-line)] hover:bg-hover ${
                !color ? "outline-2 outline-offset-1 outline-ink" : ""
              }`}
            >
              <Ban size={13} />
            </button>
            {ICON_COLORS.map((c) => (
              <button
                key={c}
                title={c}
                aria-label={c}
                aria-pressed={color === c}
                onClick={() => onChange({ icon: null, icon_color: c })}
                className={`size-6 rounded-full ${color === c ? "outline-2 outline-offset-1 outline-ink" : ""}`}
                style={{ background: c }}
              />
            ))}
            <label
              title={t("customColor")}
              className="relative grid size-6 cursor-pointer place-items-center overflow-hidden rounded-full bg-[conic-gradient(red,yellow,lime,cyan,blue,magenta,red)]"
            >
              <input
                type="color"
                aria-label={t("customColor")}
                value={color ?? "#2563eb"}
                onChange={(e) => onChange({ icon: null, icon_color: e.target.value })}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
            </label>
          </div>
          <p className="px-1 pb-1 pt-3 text-xs text-faint">{t("iconsTab")}</p>
          <div className="grid h-60 grid-cols-9 content-start overflow-x-hidden overflow-y-auto">
            {Object.entries(GLYPHS).map(([name, Icon]) => {
              const current = !page.icon && page.icon_glyph === name;
              return (
                <button
                  key={name}
                  title={name}
                  aria-label={name}
                  aria-pressed={current}
                  onClick={() => onChange({ icon: null, icon_glyph: name })}
                  className={`grid h-9 min-w-0 place-items-center rounded hover:bg-hover ${current ? "bg-active" : ""}`}
                >
                  <Icon
                    size={20}
                    strokeWidth={color ? 2 : 1.75}
                    className={color ? "" : "text-muted"}
                    style={color ? { color } : undefined}
                  />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </Popover>
  );
}
