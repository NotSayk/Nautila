/**
 * Impression (et enregistrement en PDF) d'un document HTML autonome, sans l'interface de l'application.
 * Le document est imprimé depuis un cadre caché ; à défaut, il est placé dans la page, seul visible
 * à l'impression.
 */
// Fichier autonome de Paged.js (le paquet ne l'exporte pas par son nom), servi tel quel.
import pagedUrl from "../../node_modules/pagedjs/dist/paged.polyfill.min.js?url";
import { isTauri } from "../db";

let frame: HTMLIFrameElement | null = null;

/**
 * Firefox n'imprime pas les zones de marge de @page (en-tête, pied de page, numéros de page) : le
 * document y est découpé en pages par Paged.js avant l'impression, qui les dessine lui-même.
 */
export const needsPagination = (userAgent = navigator.userAgent) => /firefox\//i.test(userAgent);

/**
 * Charge Paged.js dans le document du cadre, par un élément ajouté au DOM. Le cadre est un
 * about:blank rempli par document.write : Firefox y applique la politique de sécurité de
 * l'application (scripts du site seulement) comme dans la page, alors qu'il refuse tout script
 * dans un cadre srcdoc.
 */
function loadScript(doc: Document, src: string) {
  return new Promise<boolean>((resolve) => {
    const script = doc.createElement("script");
    script.src = src;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    doc.head.appendChild(script);
  });
}

/** Ce que Paged.js expose dans la fenêtre du cadre (window.PagedPolyfill). */
type PagedPreviewer = { on(event: "rendered", listener: () => void): void; chunker?: { rendered?: boolean } };

/**
 * Attend la fin du découpage en pages, suivi depuis l'application. Paged.js absent (fichier non
 * chargé) : impression directe, sans en-tête ni pied de page plutôt que rien.
 */
async function paginated(win: Window) {
  const previewer = (win as Window & { PagedPolyfill?: PagedPreviewer }).PagedPolyfill;
  if (!previewer || typeof previewer.on !== "function") return;
  await new Promise<void>((resolve) => {
    let finished = false;
    let poll: ReturnType<typeof setInterval> | undefined;
    let limit: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      if (finished) return;
      finished = true;
      clearInterval(poll);
      clearTimeout(limit);
      // Laisse les derniers réglages (compteurs de pages) s'appliquer.
      setTimeout(resolve, 150);
    };
    previewer.on("rendered", done);
    // Le découpage a pu finir avant qu'on l'écoute.
    poll = setInterval(() => previewer.chunker?.rendered && done(), 250);
    limit = setTimeout(done, 60_000);
  });
}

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
  const paged = needsPagination();
  // Hors de la vue mais rendu : un cadre masqué (display: none) ne s'imprime pas. Pour le découpage
  // en pages, le cadre a une vraie taille (en dehors de l'écran) : les mesures en dépendent.
  f.style.cssText = paged
    ? "position:fixed;left:-20000px;top:0;width:1200px;height:900px;border:0;opacity:0;pointer-events:none"
    : "position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none";
  if (paged) {
    document.body.appendChild(f);
    const doc = f.contentDocument;
    if (!doc) throw new Error("print frame unavailable");
    doc.open();
    doc.write(html);
    doc.close();
  } else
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
  // Paged.js non chargé : impression directe, sans en-tête ni pied de page plutôt que rien.
  if (paged && (await loadScript(win.document, new URL(pagedUrl, location.href).href))) await paginated(win);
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
