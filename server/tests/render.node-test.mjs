// Rendu imprimé par le connecteur MCP (render_page) : demande l'application construite (dist/,
// `npm run build`) et Chromium (CHROMIUM_PATH ou celui de Playwright). Sans eux, le test est ignoré.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";
import { PASSWORD, call, countColor, reportDoc, solidPng, start, wait } from "./helpers.mjs";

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

  it("garde toutes les images après update_page avec le même texte et après edit_page", async (t) => {
    if (!existsSync(`${DIST}/render.html`)) return t.skip("application non construite (npm run build)");
    const srv = await start({ STATIC_DIR: DIST });
    try {
      const reg = await call(srv.url, "/api/register", { body: { username: "figures", password: PASSWORD } });
      const token = reg.json.token;
      const { json } = await call(srv.url, "/api/token", { token });
      const mcp = (name, args) =>
        call(srv.url, "/mcp", {
          token: json.token,
          body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
        }).then((res) => res.json.result);
      const tool = async (name, args) => {
        const result = await mcp(name, args);
        assert.equal(result.isError, undefined, JSON.stringify(result).slice(0, 500));
        return JSON.parse(result.content[0].text);
      };
      // Une image rouge en fichier joint, une bleue intégrée au document (data:).
      const RED = [220, 30, 30];
      const BLUE = [30, 60, 220];
      const red = solidPng(240, 140, RED).toString("base64");
      const blue = `data:image/png;base64,${solidPng(240, 140, BLUE).toString("base64")}`;
      const page = { id: "fig", title: "Figures", kind: "note", layout: "a4", ydoc: reportDoc("nautila-file:rouge", blue), body: "", import_md: null, updated_at: 1 };
      await call(srv.url, "/api/sync", {
        token,
        body: {
          since: 0,
          changes: [
            { tbl: "files", id: "rouge", at: 1, data: { id: "rouge", name: "rouge.png", mime: "image/png", data: red, created_at: 1 } },
            { tbl: "pages", id: "fig", at: 1, data: page },
          ],
        },
      });
      const pixels = async () => {
        const png = await mcp("render_page", { page_id: "fig", format: "png", pages: "1", scale: 0.5 });
        if (png.isError && /Rendu indisponible/.test(png.content[0].text)) return null;
        assert.equal(png.isError, undefined, JSON.stringify(png).slice(0, 500));
        const image = Buffer.from(png.content[1].data, "base64");
        return { red: countColor(image, RED), blue: countColor(image, BLUE) };
      };
      const initial = await pixels();
      if (!initial) return t.skip("Chromium indisponible");
      assert.ok(initial.red > 1000 && initial.blue > 1000, JSON.stringify(initial));
      const same = (p) => {
        assert.ok(Math.abs(p.red - initial.red) < initial.red * 0.05, JSON.stringify([p, initial]));
        assert.ok(Math.abs(p.blue - initial.blue) < initial.blue * 0.05, JSON.stringify([p, initial]));
      };

      const read = await tool("read_page", { page_id: "fig" });
      await tool("update_page", { page_id: "fig", markdown: read.text, base_version: read.version });
      assert.deepEqual(await pixels(), initial);

      const para = await tool("edit_page", {
        page_id: "fig",
        base_version: read.version,
        edits: [{ old_text: "Le paragraphe entre deux figures.", new_text: "Un paragraphe réécrit entre les deux figures." }],
      });
      same(await pixels());
      const caption = await tool("edit_page", {
        page_id: "fig",
        base_version: para.version,
        edits: [{ old_text: "Figure 2 : liste", new_text: "Figure 2 : liste des DS" }],
      });
      same(await pixels());
      // Le texte relu contient les deux modifications et les mêmes références d'images.
      const after = await tool("read_page", { page_id: "fig" });
      assert.equal(after.version, caption.version);
      assert.match(after.text, /Un paragraphe réécrit/);
      assert.match(after.text, /!\[Figure 2 : liste des DS\]\(nautila-file:[\w-]+\)/);
      assert.match(after.text, /<!-- image: largeur 300px, centre -->/);
      // Les opérations sont bien appliquées au rendu : l'image retirée disparaît, l'autre reste.
      const [figure] = /<!-- image: largeur 300px, centre -->\n!\[[^\]]*\]\([^)]*\)\n\n/.exec(after.text);
      await tool("edit_page", { page_id: "fig", base_version: after.version, edits: [{ old_text: figure, new_text: "" }] });
      const removed = await pixels();
      assert.equal(removed.blue, 0);
      assert.ok(Math.abs(removed.red - initial.red) < initial.red * 0.05, JSON.stringify(removed));
    } finally {
      await srv.stop();
    }
  });
  it("un rendu trop long continue sur le serveur : la relance renvoie le résultat, puis le cache", async (t) => {
    if (!existsSync(`${DIST}/render.html`)) return t.skip("application non construite (npm run build)");
    // Délai d'attente d'1 ms : chaque premier appel rend la main avant la fin du rendu.
    const srv = await start({ STATIC_DIR: DIST, RENDER_WAIT_MS: "1" });
    try {
      const reg = await call(srv.url, "/api/register", { body: { username: "patient", password: PASSWORD } });
      const { json } = await call(srv.url, "/api/token", { token: reg.json.token });
      const mcp = (name, args) =>
        call(srv.url, "/mcp", {
          token: json.token,
          body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
        }).then((res) => res.json.result);
      const created = await mcp("create_page", { title: "Long", markdown: "Un texte.", layout: "a4" });
      const { id } = JSON.parse(created.content[0].text);

      const first = await mcp("render_page", { page_id: id });
      assert.equal(first.isError, true);
      if (/Rendu indisponible/.test(first.content[0].text)) return t.skip(first.content[0].text);
      assert.match(first.content[0].text, /continue sur le serveur : relance render_page/);
      // Les relances retrouvent le rendu commencé au lieu d'en lancer un autre, puis le renvoient.
      let done;
      for (let i = 0; i < 120 && !done; i++) {
        const again = await mcp("render_page", { page_id: id });
        if (again.isError) {
          if (/Rendu indisponible/.test(again.content[0].text)) return t.skip(again.content[0].text);
          assert.match(again.content[0].text, /continue sur le serveur/);
          await wait(500);
        } else done = again;
      }
      assert.ok(done, "le rendu n'a jamais été renvoyé");
      const info = JSON.parse(done.content[0].text);
      assert.equal(info.pages, 1);
      assert.ok(info.bytes > 1000);
      // Déjà rendu : renvoyé tout de suite, même avec ce délai d'1 ms.
      const cached = await mcp("render_page", { page_id: id });
      assert.equal(cached.isError, undefined);
      assert.equal(cached.content[1].resource.blob, done.content[1].resource.blob);
      // Une page modifiée est rendue à nouveau.
      await mcp("update_page", { page_id: id, markdown: "Un autre texte." });
      assert.equal((await mcp("render_page", { page_id: id })).isError, true);
    } finally {
      await srv.stop();
    }
  });

  it("ne coupe pas un petit bloc de code en bas de page, et garde trois lignes de chaque côté d'un long", async (t) => {
    if (!existsSync(`${DIST}/render.html`)) return t.skip("application non construite (npm run build)");
    const srv = await start({ STATIC_DIR: DIST });
    try {
      const reg = await call(srv.url, "/api/register", { body: { username: "code", password: PASSWORD } });
      const { json } = await call(srv.url, "/api/token", { token: reg.json.token });
      const mcp = (name, args) =>
        call(srv.url, "/mcp", {
          token: json.token,
          body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
        }).then((res) => res.json.result);
      const created = await mcp("create_page", { title: "", markdown: "Brouillon", layout: "a4" });
      const { id } = JSON.parse(created.content[0].text);
      // Mots-clés colorés (rouge de la coloration syntaxique) : une ligne de code = une part du rouge.
      const KEYWORD = [215, 58, 73];
      const redByPage = async (space, lines) => {
        const code = Array.from({ length: lines }, (_, i) => `const v${i} = ${i};`).join("\n");
        const markdown = `<!-- espace: ${space}mm -->\n\n\`\`\`js\n${code}\n\`\`\`\n\nFin.`;
        const updated = await mcp("update_page", { page_id: id, markdown });
        assert.equal(updated.isError, undefined, JSON.stringify(updated));
        const png = await mcp("render_page", { page_id: id, format: "png", pages: "1-2", scale: 1 });
        if (png.isError && /Rendu indisponible/.test(png.content[0].text)) return null;
        assert.equal(png.isError, undefined, JSON.stringify(png).slice(0, 500));
        return png.content.slice(1).map((c) => countColor(Buffer.from(c.data, "base64"), KEYWORD, 150));
      };
      // Bloc de 3 lignes à cheval sur le bas de la page 1 (226 à 234 mm d'espace avant lui :
      // Chromium le coupait en 2 + 1) : il passe entier sur la page 2.
      for (const space of [226, 230, 234]) {
        const red = await redByPage(space, 3);
        if (!red) return t.skip("Chromium indisponible");
        assert.ok(red[0] + red[1] > 0, JSON.stringify(red));
        assert.ok(red[0] === 0 || red[1] === 0, `espace ${space} mm : bloc coupé ${JSON.stringify(red)}`);
      }
      // Bloc de 12 lignes coupé : trois lignes au moins de chaque côté.
      for (const space of [196, 204, 212, 220, 228]) {
        const [a, b] = await redByPage(space, 12);
        const shortest = Math.min(a, b) / (a + b);
        assert.ok(shortest === 0 || shortest >= 2.5 / 12, `espace ${space} mm : ${JSON.stringify([a, b])}`);
      }
    } finally {
      await srv.stop();
    }
  });
});
