import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "../i18n";
import type { NautilaEditor } from "./schema";

/** Blocs qui proposent « Copier » en haut à droite : code, citations, encadrés. */
const COPYABLE = ["codeBlock", "quote", "callout"];
const SELECTOR = COPYABLE.map((type) => `.bn-block-content[data-content-type="${type}"]`).join(", ");

/** Texte d'un bloc tel qu'il s'affiche (sans le sélecteur de langage ni l'icône d'un encadré). */
export function blockText(el: Element): string {
  const part = el.querySelector("pre code, blockquote, .callout-text, .bn-inline-content") ?? el;
  return ((part as HTMLElement).innerText ?? part.textContent ?? "").replace(/\n$/, "");
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Contexte non sécurisé ou permission refusée : repli sur l'ancienne commande.
    const area = document.createElement("textarea");
    area.value = text;
    area.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

/**
 * Bouton « Copier » posé en haut à droite du bloc de code, de la citation ou de l'encadré survolé
 * (ou de celui qui contient le curseur, sur un écran tactile). Il flotte au-dessus de l'éditeur :
 * le contenu des blocs n'est pas touché.
 */
export function CopyBlockButton({ editor }: { editor: NautilaEditor }) {
  const t = useT();
  const [target, setTarget] = useState<{ el: Element; top: number; right: number } | null>(null);
  const [done, setDone] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const shown = useRef<Element | null>(null);

  useEffect(() => {
    const root = editor.domElement;
    if (!root) return;
    const place = (el: Element | null) => {
      if (!el) return setTarget(null);
      const box = el.getBoundingClientRect();
      if (shown.current !== el) setDone(false);
      shown.current = el;
      setTarget({ el, top: box.top + 6, right: window.innerWidth - box.right + 6 });
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      if (button.current?.contains(e.target as Node)) return;
      place((e.target as Element).closest?.(SELECTOR) ?? null);
    };
    const onLeave = (e: PointerEvent) => {
      if (!button.current?.contains(e.relatedTarget as Node)) setTarget(null);
    };
    // Écran tactile : le bloc où se trouve le curseur.
    const onSelection = () => {
      try {
        const block = editor.getTextCursorPosition().block;
        if (!COPYABLE.includes(block.type)) return;
        place(root.querySelector(`[data-id="${CSS.escape(block.id)}"] ${SELECTOR}`));
      } catch {
        /* pas de curseur dans l'éditeur */
      }
    };
    const hide = () => setTarget(null);
    const onTouch = () => setTimeout(onSelection, 50);
    root.addEventListener("pointermove", onMove);
    root.addEventListener("pointerleave", onLeave);
    root.addEventListener("touchend", onTouch);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      root.removeEventListener("pointermove", onMove);
      root.removeEventListener("pointerleave", onLeave);
      root.removeEventListener("touchend", onTouch);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [editor]);

  if (!target || !target.el.isConnected) return null;
  const label = done ? t("copied") : t("copyBlock");
  // Dans le corps du document : une feuille A4 réduite (transform) décalerait un élément fixe.
  return createPortal(
    <button
      ref={button}
      type="button"
      aria-label={label}
      title={label}
      onPointerLeave={(e) => {
        if (!target.el.contains(e.relatedTarget as Node)) setTarget(null);
      }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={async () => {
        if (await copy(blockText(target.el))) setDone(true);
      }}
      className="no-print fixed z-20 grid size-7 place-items-center rounded-md bg-pop/90 text-muted shadow-pop backdrop-blur hover:text-ink"
      style={{ top: target.top, right: target.right }}
    >
      {done ? <Check size={15} className="text-[#16a34a]" /> : <Copy size={15} />}
    </button>,
    document.body,
  );
}
