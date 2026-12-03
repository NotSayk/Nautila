/**
 * Impression (et enregistrement en PDF) d'un document HTML autonome, sans l'interface de l'application.
 * Le document est imprimé depuis un cadre caché ; à défaut, il est placé dans la page, seul visible
 * à l'impression.
 */
import { isTauri } from "../db";

let frame: HTMLIFrameElement | null = null;

/** Attend les images (décodées) et les polices d'un document, quelques secondes au plus. */
const ready = (doc: Document | ShadowRoot) =>
  Promise.race([loaded(doc), new Promise((resolve) => setTimeout(resolve, 5000))]);

async function loaded(doc: Document | ShadowRoot) {
  const images = [...doc.querySelectorAll("img")];
  await Promise.all(images.map((img) => img.decode().catch(() => undefined)));
  // Le document d'un cadre vient d'un autre contexte : instanceof Document y serait faux.
  const owner = doc.nodeType === Node.DOCUMENT_NODE ? (doc as Document) : doc.ownerDocument;
  await owner?.fonts?.ready;
}

async function printInFrame(html: string) {
  frame?.remove();
  const f = document.createElement("iframe");
  frame = f;
  f.setAttribute("aria-hidden", "true");
  f.tabIndex = -1;
  // Hors de la vue mais rendu : un cadre masqué (display: none) ne s'imprime pas.
  f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none";
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("print frame timeout")), 20_000);
    f.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    f.srcdoc = html;
    document.body.appendChild(f);
  });
  const win = f.contentWindow;
  if (!win) throw new Error("print frame unavailable");
  await ready(win.document);
  win.addEventListener("afterprint", () => setTimeout(() => f === frame && (f.remove(), (frame = null)), 1000), {
    once: true,
  });
  win.focus();
  win.print();
}

/** Blocs `@page { … }` d'une feuille de style (accolades imbriquées comprises). */
export function pageRules(css: string): string {
  const out: string[] = [];
  for (let at = css.indexOf("@page"); at >= 0; at = css.indexOf("@page", at + 1)) {
    const open = css.indexOf("{", at);
    if (open < 0) break;
    let depth = 0;
    let end = open;
    for (; end < css.length; end++) {
      if (css[end] === "{") depth++;
      else if (css[end] === "}" && --depth === 0) break;
    }
    out.push(css.slice(at, end + 1));
    at = end;
  }
  return out.join("\n");
}

/** Repli : le document est ajouté à la page (dans une racine fantôme, pour isoler ses styles). */
async function printInPage(html: string) {
  document.querySelector(".print-export")?.remove();
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const css = [...parsed.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n");
  const host = document.createElement("div");
  host.className = "print-export";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${css}</style>${parsed.body.innerHTML}`;
  document.body.appendChild(host);
  // Les règles @page (format, marges, en-tête) sont ignorées dans une racine fantôme : elles vont dans la page.
  const pageStyle = document.createElement("style");
  pageStyle.textContent = pageRules(css);
  document.head.appendChild(pageStyle);
  document.documentElement.classList.add("printing-export");
  const done = () => {
    document.documentElement.classList.remove("printing-export");
    host.remove();
    pageStyle.remove();
  };
  window.addEventListener("afterprint", done, { once: true });
  // L'impression native ne signale pas toujours sa fin : retour dans l'application = terminé.
  setTimeout(() => document.addEventListener("pointerdown", done, { once: true }), 500);
  await ready(root);
  // Sous macOS, l'application de bureau remplace window.print par l'impression native (promesse).
  await Promise.resolve(window.print() as unknown);
}

/**
 * Le nom proposé pour le PDF vient du titre du document imprimé : celui de l'application est
 * remplacé le temps de l'impression (cadre caché ou page entière, selon le navigateur).
 */
function setPrintTitle(title: string | undefined): () => void {
  if (!title) return () => undefined;
  const before = document.title;
  document.title = title;
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    document.title = before;
  };
  window.addEventListener("afterprint", restore, { once: true });
  // L'impression native ne signale pas toujours sa fin : retour dans l'application = terminé.
  setTimeout(() => document.addEventListener("pointerdown", restore, { once: true }), 500);
  return restore;
}

export async function printHtml(html: string, title?: string) {
  setPrintTitle(title);
  // WKWebView (application de bureau sous macOS) n'imprime pas un cadre : seule la page entière s'imprime.
  const frameless = isTauri() && /Macintosh|Mac OS X|iPhone|iPad/.test(navigator.userAgent);
  if (!frameless) {
    try {
      await printInFrame(html);
      return;
    } catch {
      frame?.remove();
      frame = null;
    }
  }
  try {
    await printInPage(html);
  } catch {
    window.print();
  }
}
