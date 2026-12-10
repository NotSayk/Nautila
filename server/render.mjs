/**
 * Rendu imprimé d'une page (outil MCP render_page) : la page `render.html` de l'application web
 * (STATIC_DIR, voir src/render/render.ts) produit le document HTML de l'export PDF, que Chromium
 * imprime. Deux passages quand le document affiche des numéros de page (sommaire, {pages} après une
 * page de garde) : le premier PDF donne la page de chaque titre, le second les affiche.
 *
 * Chromium sans écran est piloté par playwright-core (dépendance facultative du serveur) ; son
 * exécutable : CHROMIUM_PATH, sinon celui que Playwright connaît. Le contenu rendu ne peut rien
 * charger d'autre que les fichiers de l'application et ceux de l'utilisateur (le reste est refusé :
 * pas de requête vers le réseau du serveur), et le document imprimé est rendu sans JavaScript.
 */
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";

const ORIGIN = "http://nautila.render";
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};
const TIMEOUT = 60_000;

export class RenderUnavailable extends Error {}

let launching = null;
/** Une seule instance de Chromium, lancée au premier rendu et gardée ensuite. */
async function browser() {
  if (launching) {
    const b = await launching.catch(() => null);
    if (b?.isConnected()) return b;
  }
  launching = (async () => {
    let chromium;
    try {
      ({ chromium } = await import("playwright-core"));
    } catch {
      try {
        ({ chromium } = await import("playwright"));
      } catch {
        throw new RenderUnavailable(
          "Rendu indisponible : le serveur n'a pas playwright-core (npm install dans server/) ni Chromium",
        );
      }
    }
    try {
      return await chromium.launch({
        executablePath: process.env.CHROMIUM_PATH || undefined,
        chromiumSandbox: false,
        args: ["--disable-dev-shm-usage", "--font-render-hinting=none"],
      });
    } catch (err) {
      throw new RenderUnavailable(
        `Rendu indisponible : Chromium ne démarre pas (${String(err?.message ?? err)
          .split("\n")[0]
          .slice(0, 200)}). Indique son chemin dans CHROMIUM_PATH.`,
      );
    }
  })();
  return launching;
}

/** Fichiers de l'application (render.html, scripts, polices), servis à Chromium sans passer par le réseau. */
function serveApp(staticDir) {
  return async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort("blockedbyclient");
    let path;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return route.abort("blockedbyclient");
    }
    const file = normalize(join(staticDir, path));
    if (!file.startsWith(staticDir + sep)) return route.abort("blockedbyclient");
    const found = await stat(file).then(
      (s) => s.isFile(),
      () => false,
    );
    if (!found) return route.fulfill({ status: 404, body: "not found" });
    return route.fulfill({
      status: 200,
      contentType: TYPES[extname(file)] ?? "application/octet-stream",
      body: await readFile(file),
    });
  };
}

const withTimeout = (promise, what) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${what} : délai dépassé`)), TIMEOUT).unref()),
  ]);

/** Pages demandées ("1-3,5"), limitées au document. */
export function pageSelection(spec, count, max = 20) {
  if (spec === undefined || spec === null || spec === "")
    return Array.from({ length: Math.min(count, max) }, (_, i) => i + 1);
  const out = new Set();
  for (const part of String(spec).split(",")) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) throw new Error(`pages : « ${part.trim()} » n'est pas un numéro ni un intervalle (ex. "1-3,5")`);
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    for (let n = Math.max(1, a); n <= Math.min(count, b) && out.size < max; n++) out.add(n);
  }
  return [...out].sort((x, y) => x - y);
}

/**
 * Rend une page. `input` : voir RenderInput (src/render/render.ts) ; `loadFile(url)` : fichier
 * joint `nautila-file:…` ({ name, mime, data }) ou null. Renvoie le PDF, ou des PNG par page.
 */
/**
 * Rend une page. Si Chromium s'est arrêté pendant le rendu (plantage, manque de mémoire), il est
 * relancé et le rendu refait une fois.
 */
export async function renderPage(options) {
  try {
    return await renderOnce(options);
  } catch (err) {
    if (err instanceof RenderUnavailable) throw err;
    const b = await launching?.catch(() => null);
    if (b?.isConnected()) throw err;
    return renderOnce(options);
  }
}

async function renderOnce({ staticDir, input, loadFile, format = "pdf", pages, scale = 1.5 }) {
  if (!staticDir)
    throw new RenderUnavailable("Rendu indisponible : le serveur ne sert pas l'application web (STATIC_DIR)");
  const index = await stat(join(staticDir, "render.html")).catch(() => null);
  if (!index)
    throw new RenderUnavailable("Rendu indisponible : render.html manque dans STATIC_DIR (reconstruire l'application)");
  const b = await browser();
  // Contexte de l'application de rendu (JavaScript actif, seulement ses propres fichiers).
  const app = await b.newContext({ serviceWorkers: "block" });
  // Contexte d'impression : document produit par l'application, sans JavaScript ni réseau.
  const paper = await b.newContext({ javaScriptEnabled: false, serviceWorkers: "block" });
  try {
    await app.route("**/*", serveApp(staticDir));
    await paper.route("**/*", (route) => route.abort("blockedbyclient"));
    const renderer = await app.newPage();
    await renderer.exposeFunction("nautilaFile", async (url) => {
      try {
        return (await loadFile(String(url))) ?? null;
      } catch {
        return null;
      }
    });
    await withTimeout(renderer.goto(`${ORIGIN}/render.html`), "chargement du rendu");
    await withTimeout(
      renderer.waitForFunction(() => document.documentElement.dataset.ready === "1"),
      "chargement du rendu",
    );
    const sheet = await paper.newPage();
    const print = async (html) => {
      await sheet.setContent(html, { waitUntil: "load", timeout: TIMEOUT });
      return withTimeout(
        sheet.pdf({ preferCSSPageSize: true, printBackground: true, outline: true, tagged: true }),
        "impression",
      );
    };
    const render = (extra = {}) =>
      withTimeout(
        renderer.evaluate((i) => window.nautilaRender(i), { ...input, ...extra }),
        "mise en page",
      );

    let out = await render();
    let pdf = await print(out.html);
    let info = await renderer.evaluate(
      ([data, anchors]) => window.nautilaPdfInfo(data, anchors),
      [pdf.toString("base64"), Object.keys(out.anchors)],
    );
    if (out.numbered) {
      // Second passage : numéros des titres dans le sommaire, nombre de pages après une page de garde.
      const tocPages = {};
      for (const [anchor, index] of Object.entries(info.dests))
        tocPages[out.anchors[anchor]] = index - out.coverPages + out.firstNumber;
      out = await render({ tocPages, lastPage: Math.max(0, info.pages - out.coverPages) });
      pdf = await print(out.html);
      info = await renderer.evaluate(([data]) => window.nautilaPdfInfo(data, []), [pdf.toString("base64")]);
    }
    const meta = {
      pages: info.pages,
      cover_pages: out.coverPages,
      first_page_number: out.firstNumber,
      sheet: out.sheet,
    };
    if (format !== "png") return { ...meta, pdf };
    const wanted = pageSelection(pages, info.pages);
    const images = await withTimeout(
      renderer.evaluate(
        ([data, list, s]) => window.nautilaPdfPng(data, list, s),
        [pdf.toString("base64"), wanted, scale],
      ),
      "images",
    );
    return { ...meta, images: images.map((png, i) => ({ page: wanted[i], png })) };
  } finally {
    await app.close().catch(() => {});
    await paper.close().catch(() => {});
  }
}

/** Ferme Chromium (arrêt du serveur, tests). */
export async function closeRenderer() {
  const b = await launching?.catch(() => null);
  launching = null;
  await b?.close().catch(() => {});
}
