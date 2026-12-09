// Rendu imprimé par le connecteur MCP (render_page) : demande l'application construite (dist/,
// `npm run build`) et Chromium (CHROMIUM_PATH ou celui de Playwright). Sans eux, le test est ignoré.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";
import { PASSWORD, call, start } from "./helpers.mjs";

const DIST = new URL("../../dist", import.meta.url).pathname;

describe("rendu imprimé (render_page)", () => {
  it("rend un rapport mis en forme uniquement par le MCP : thème, page de garde, pied, sommaire", async (t) => {
    if (!existsSync(`${DIST}/render.html`)) return t.skip("application non construite (npm run build)");
    const srv = await start({ STATIC_DIR: DIST });
    try {
      const reg = await call(srv.url, "/api/register", { body: { username: "rendu", password: PASSWORD } });
      const { json } = await call(srv.url, "/api/token", { token: reg.json.token });
      const mcp = (name, args) =>
        call(srv.url, "/mcp", {
          token: json.token,
          body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
        }).then((res) => res.json.result);
      const created = await mcp("create_page", { title: "Rapport de stage", markdown: "Brouillon", layout: "a4" });
      const { id } = JSON.parse(created.content[0].text);
      const markdown = [
        "<!-- page de garde\ntitre: Rapport de stage\nauteurs: Alice Martin\nétablissement: Université de Lyon\ndate: Juin 2026\n-->",
        "<!-- sommaire -->",
        "<!-- saut de page -->",
        "# Introduction",
        "Texte de l'introduction.",
        "<!-- saut de page -->",
        "# Conclusion",
        "Fin.",
      ].join("\n\n");
      const updated = await mcp("update_page", {
        page_id: id,
        theme: "rapport-sobre",
        style: { footer: { center: "page {page} / {pages}" } },
        markdown,
      });
      assert.equal(updated.isError, undefined, JSON.stringify(updated));

      const pdf = await mcp("render_page", { page_id: id });
      if (pdf.isError && /Rendu indisponible/.test(pdf.content[0].text)) return t.skip(pdf.content[0].text);
      assert.equal(pdf.isError, undefined, JSON.stringify(pdf).slice(0, 500));
      const info = JSON.parse(pdf.content[0].text);
      // Page de garde, sommaire, introduction, conclusion ; la page de garde n'est pas comptée.
      assert.equal(info.pages, 4);
      assert.equal(info.cover_pages, 1);
      const bytes = Buffer.from(pdf.content[1].resource.blob, "base64");
      assert.equal(pdf.content[1].resource.mimeType, "application/pdf");
      assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
      // Police du thème intégrée au PDF.
      assert.match(bytes.toString("latin1"), /Tinos/);

      const png = await mcp("render_page", { page_id: id, format: "png", pages: "1-2", scale: 0.5 });
      assert.equal(png.isError, undefined);
      assert.deepEqual(JSON.parse(png.content[0].text).rendered, [1, 2]);
      assert.equal(png.content.length, 3);
      assert.equal(png.content[1].mimeType, "image/png");
      assert.equal(Buffer.from(png.content[1].data, "base64").subarray(1, 4).toString(), "PNG");
    } finally {
      await srv.stop();
    }
  });
});
