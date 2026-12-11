// Aller-retour par l'éditeur de l'application : une page écrite par le MCP, ouverte dans
// l'application (qui applique les modifications en attente puis réenregistre la page), doit se
// relire à l'identique par read_page : mêmes extensions de mise en page, même style.
// Demande l'application construite (dist/, `npm run build`), playwright-core et Chromium
// (CHROMIUM_PATH ou celui de Playwright). Sans eux, le test est ignoré.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";
import { PASSWORD, call, start, until, wait } from "./helpers.mjs";

const DIST = new URL("../../dist", import.meta.url).pathname;

const MARKDOWN = [
  '<!-- sommaire: niveaux 1-2, titre "Table des matières" -->',
  "<!-- hors sommaire -->\n# Remerciements",
  "Merci à toute l'équipe.",
  "# Introduction",
  "Texte de l'introduction.",
  "<!-- tableau: largeur 100%, colonnes 42% 13% 45% -->\n| Élément | Quantité | Commentaire |\n| --- | --- | --- |\n| A | 1 | Valeur |\n| B | 2 | Valeur |",
  "| Sans | Réglage |\n| --- | --- |\n| x | y |",
  "<!-- image: largeur 100%, centre, ajuster 70%, flottante -->\n![Figure 1 : schéma](https://exemple.fr/schema.png)",
  "<!-- image: largeur 60%, centre -->\n![Figure 2 : détail](https://exemple.fr/detail.png)",
  "<!-- note de relecture : vérifier les chiffres -->",
  "<!-- réglage-futur: largeur 100% -->\n| C | D |\n| --- | --- |\n| z | w |",
  "## Méthode",
  "Fin.",
].join("\n\n");

const STYLE = {
  toc: { depth: 2 },
  table: { width: "full", borders: "all", header: "shaded" },
  headings: { h1: { pageBreakBefore: "always" } },
  lang: "fr",
  hyphenate: false,
};

async function browser() {
  let chromium;
  try {
    ({ chromium } = await import("playwright-core"));
  } catch {
    return null;
  }
  try {
    return await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  } catch {
    return null;
  }
}

describe("éditeur de l'application", () => {
  it("rouvre une page MCP et la réenregistre sans rien perdre de sa mise en page", async (t) => {
    if (!existsSync(`${DIST}/index.html`)) return t.skip("application non construite (npm run build)");
    const b = await browser();
    if (!b) return t.skip("Chromium ou playwright-core indisponible");
    const srv = await start({ STATIC_DIR: DIST, REGISTRATION: "open" });
    try {
      const reg = await call(srv.url, "/api/register", { body: { username: "agent", password: PASSWORD } });
      const { json } = await call(srv.url, "/api/token", { token: reg.json.token });
      const tool = async (name, args) => {
        const res = await call(srv.url, "/mcp", {
          token: json.token,
          body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
        });
        const result = res.json.result;
        assert.equal(result.isError, undefined, JSON.stringify(result));
        return JSON.parse(result.content[0].text);
      };
      const { id } = await tool("create_page", {
        title: "Rapport",
        markdown: MARKDOWN,
        layout: "a4",
        theme: "rapport-sobre",
        style: STYLE,
      });
      const before = await tool("read_page", { page_id: id });
      assert.ok(before.style.pending, "modifications en attente avant l'ouverture");

      // Ouverture dans l'application : connexion, puis la page.
      const page = await b.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(srv.url);
      await page.getByRole("button", { name: "Sign in" }).first().click();
      await page.fill('input[placeholder="https://notes.example.org"]', srv.url);
      await page.fill('input[autocomplete="username"]', "agent");
      await page.fill('input[autocomplete="current-password"]', PASSWORD);
      await page.getByRole("button", { name: "Log in" }).click();
      await page.locator(".bn-editor, [data-page-id], nav").first().waitFor({ timeout: 15000 }).catch(() => {});
      await wait(1500);
      await page.goto(`${srv.url}/#/page/${id}`);
      await page.locator(".bn-editor table").first().waitFor({ timeout: 15000 });

      // Modifications appliquées et page réenregistrée par l'éditeur.
      let after;
      await until(async () => {
        after = await tool("read_page", { page_id: id });
        return !after.style.pending;
      }, 20000);
      assert.equal(after.style.pending, undefined, "modifications appliquées par l'éditeur");
      assert.equal(after.text, before.text);
      assert.deepEqual(after.style.document, STYLE);
      assert.equal(after.style.theme, "rapport-sobre");

      // L'éditeur affiche les réglages.
      const labels = await page.locator(".bn-editor [data-nt-setting]").evaluateAll((els) =>
        els.map((el) => el.getAttribute("data-nt-setting")),
      );
      assert.ok(labels.includes("Levels 1–2"), JSON.stringify(labels));
      assert.ok(labels.includes("not in contents"), JSON.stringify(labels));
      assert.ok(labels.includes("Width 100% · columns 42 / 13 / 45%"), JSON.stringify(labels));
      assert.ok(labels.includes("100% · fit 70% · floating"), JSON.stringify(labels));
      assert.equal(await page.locator(".bn-editor table").count(), 3);
      assert.equal(await page.locator(".bn-editor .nt-comment").count(), 2);

      // Une autre modification par MCP, la page ouverte : seul le texte visé change.
      const edited = await tool("edit_page", {
        page_id: id,
        base_version: after.version,
        edits: [{ old_text: "Texte de l'introduction.", new_text: "Texte revu de l'introduction." }],
      });
      assert.ok(edited);
      let again;
      await until(async () => {
        again = await tool("read_page", { page_id: id });
        return !again.style.pending && again.text.includes("Texte revu");
      }, 20000);
      assert.equal(again.text, before.text.replace("Texte de l'introduction.", "Texte revu de l'introduction."));
      assert.deepEqual(again.style.document, STYLE);
      assert.deepEqual(errors, []);
    } finally {
      await b.close();
      await srv.stop();
    }
  });
});
