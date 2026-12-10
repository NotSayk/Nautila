// Outils MCP qui modifient une page avec des images : références stables, edit_page, versions, list_files.
//   cd server && npm test
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import * as Y from "yjs";
import { PASSWORD, PNG, call, fileRow, reportDoc, start } from "./helpers.mjs";

/**
 * Document dont les 22 titres de niveau 4 sont des sous-blocs de 4 titres de premier niveau, avec un
 * sommaire à options, un titre hors sommaire, un tableau à largeur choisie et une image à ajuster.
 */
function nestedDoc() {
  const doc = new Y.Doc();
  const el = (name, attrs = {}, text) => {
    const e = new Y.XmlElement(name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) {
      const t = new Y.XmlText();
      t.insert(0, text);
      e.insert(0, [t]);
    }
    return e;
  };
  const container = (id, content, kids = []) => {
    const c = el("blockContainer", { id });
    c.insert(0, [content]);
    if (kids.length) {
      const g = el("blockGroup");
      g.insert(0, kids);
      c.insert(1, [g]);
    }
    return c;
  };
  const cell = (text, width) => {
    const c = el("tableCell", { colwidth: [width] });
    c.insert(0, [el("tableParagraph", {}, text)]);
    return c;
  };
  const row = (...cells) => {
    const r = el("tableRow");
    r.insert(0, cells);
    return r;
  };
  const table = el("table", { tableWidth: 100 });
  table.insert(0, [row(cell("A", 300), cell("B", 90), cell("C", 210)), row(cell("1", 300), cell("2", 90), cell("3", 210))]);
  const group = el("blockGroup");
  let n = 0;
  group.insert(0, [
    container("toc", el("toc", { minLevel: 1, maxLevel: 2, title: "Table des matières" })),
    container("hx", el("heading", { level: 2, tocExclude: true }, "Remerciements")),
    container("tb", table),
    container("im", el("image", { url: "https://exemple.fr/a.png", caption: "Schéma", fit: 70, defer: true })),
    ...Array.from({ length: 4 }, (_, k) =>
      container(
        `s${k}`,
        el("heading", { level: 2 }, `Partie ${k}`),
        Array.from({ length: k < 2 ? 6 : 5 }, () => container(`t${n}`, el("heading", { level: 4 }, `Point ${n++}`))),
      ),
    ),
  ]);
  doc.getXmlFragment("doc").insert(0, [group]);
  doc.getMap("sheet").set("layout", "a4");
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
}

describe("modification des pages avec images (MCP)", () => {
  let srv;
  let token;
  let mcpToken;
  const mcp = (name, args) =>
    call(srv.url, "/mcp", {
      token: mcpToken,
      body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    }).then((res) => res.json.result);
  const tool = async (name, args) => {
    const result = await mcp(name, args);
    assert.equal(result.isError, undefined, JSON.stringify(result));
    return JSON.parse(result.content[0].text);
  };
  const failure = async (name, args) => {
    const result = await mcp(name, args);
    assert.equal(result.isError, true, JSON.stringify(result));
    return result.content[0].text;
  };
  const record = async (tbl, id) => {
    const { json } = await call(srv.url, "/api/sync", { token, body: { since: 0 } });
    return json.changes.find((c) => c.tbl === tbl && c.id === id)?.data;
  };
  const pending = (data) => JSON.parse(data.import_md.slice("<!--nautila-edits-->".length));
  const putPage = (id, extra = {}) =>
    call(srv.url, "/api/sync", {
      token,
      body: {
        since: 0,
        changes: [
          fileRow("f1", "image/png", "png-1", "capture.png"),
          {
            tbl: "pages",
            id,
            at: Date.now(),
            data: {
              id,
              title: "Rapport",
              kind: "note",
              layout: "a4",
              ydoc: reportDoc(),
              body: "",
              import_md: null,
              updated_at: 1,
              ...extra,
            },
          },
        ],
      },
    });

  before(async () => {
    srv = await start({ REGISTRATION: "open" });
    const reg = await call(srv.url, "/api/register", { body: { username: "agent", password: PASSWORD } });
    token = reg.json.token;
    mcpToken = (await call(srv.url, "/api/token", { token })).json.token;
  });
  after(() => srv.stop());

  it("donne une référence stable à chaque image, intégrées comprises, et une version", async () => {
    await putPage("r1");
    const read = await tool("read_page", { page_id: "r1" });
    assert.match(read.version, /^v[0-9a-f]{16}$/);
    const [, dataId] = /!\[Figure 2 : liste\]\(nautila-file:([\w-]+)\)/.exec(read.text);
    assert.equal(
      read.text,
      [
        "# Résultats",
        "<!-- image: largeur 400px, centre -->\n![Figure 1 : accueil](nautila-file:f1)",
        "Le paragraphe entre deux figures.",
        `<!-- image: largeur 300px, centre -->\n![Figure 2 : liste](nautila-file:${dataId})`,
        "Conclusion.",
      ].join("\n\n"),
    );
    // L'image intégrée est devenue un fichier joint du compte, au même identifiant à chaque lecture.
    const file = await record("files", dataId);
    assert.equal(file.mime, "image/png");
    assert.equal(file.data, PNG.split(",")[1]);
    assert.ok(await record("page_files", `r1|${dataId}`));
    assert.equal((await tool("read_page", { page_id: "r1" })).text, read.text);
    assert.equal((await tool("read_page", { page_id: "r1" })).version, read.version);
  });

  it("update_page avec le texte lu ne change rien", async () => {
    await putPage("r2");
    const read = await tool("read_page", { page_id: "r2" });
    const done = await tool("update_page", { page_id: "r2", markdown: read.text, base_version: read.version });
    assert.match(done.applied, /rien à changer/);
    assert.equal(done.version, read.version);
    assert.equal((await record("pages", "r2")).import_md, null);
  });

  it("edit_page ne remplace que le paragraphe entre deux images, puis une légende", async () => {
    await putPage("r3");
    const read = await tool("read_page", { page_id: "r3" });
    const first = await tool("edit_page", {
      page_id: "r3",
      base_version: read.version,
      edits: [{ old_text: "entre deux figures", new_text: "entre les deux captures" }],
    });
    assert.notEqual(first.version, read.version);
    assert.deepEqual(first.blocks, { kept: 4, replaced: 1, added: 0, removed: 0 });
    let data = await record("pages", "r3");
    assert.deepEqual(pending(data).edits[0].patch, [
      { remove: ["p"], after: "i1", markdown: "Le paragraphe entre les deux captures." },
    ]);
    const reread = await tool("read_page", { page_id: "r3" });
    assert.equal(reread.version, first.version);
    assert.equal(reread.text, read.text.replace("entre deux figures", "entre les deux captures"));

    // Deuxième modification, sur la version renvoyée : les opérations sont recalculées sur le document.
    const second = await tool("edit_page", {
      page_id: "r3",
      base_version: first.version,
      edits: [{ old_text: "Figure 1 : accueil", new_text: "Figure 1 : écran d'accueil" }],
    });
    data = await record("pages", "r3");
    const edits = pending(data).edits;
    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0].patch, [
      {
        remove: ["i1"],
        after: "h",
        markdown: "<!-- image: largeur 400px, centre -->\n![Figure 1 : écran d'accueil](nautila-file:f1)",
      },
      { remove: ["p"], after: "i1", markdown: "Le paragraphe entre les deux captures." },
    ]);
    assert.equal((await tool("read_page", { page_id: "r3" })).version, second.version);
  });

  it("edit_page refuse un old_text absent ou en double sans rien changer", async () => {
    await putPage("r4");
    const read = await tool("read_page", { page_id: "r4" });
    const before = await record("pages", "r4");
    const absent = await failure("edit_page", {
      page_id: "r4",
      base_version: read.version,
      edits: [
        { old_text: "Conclusion.", new_text: "Fin." },
        { old_text: "texte absent", new_text: "x" },
      ],
    });
    assert.match(absent, /edit 2 : old_text est introuvable/);
    assert.match(absent, /Aucune modification/);
    const twice = await failure("edit_page", {
      page_id: "r4",
      base_version: read.version,
      edits: [{ old_text: "Figure", new_text: "Fig." }],
    });
    assert.match(twice, /edit 1 : old_text apparaît 2 fois/);
    assert.deepEqual(await record("pages", "r4"), before);
    assert.match(
      await failure("edit_page", { page_id: "r4", edits: [{ old_text: "a", new_text: "b" }] }),
      /base_version/,
    );
  });

  it("refuse une base_version dépassée avec la version actuelle", async () => {
    await putPage("r5");
    const read = await tool("read_page", { page_id: "r5" });
    // L'utilisateur modifie la page dans l'application entre-temps.
    await putPage("r5", { title: "Rapport final" });
    const current = (await tool("read_page", { page_id: "r5" })).version;
    for (const [name, args] of [
      ["edit_page", { edits: [{ old_text: "Conclusion.", new_text: "Fin." }] }],
      ["update_page", { markdown: "Tout autre chose" }],
    ]) {
      const text = await failure(name, { page_id: "r5", base_version: read.version, ...args });
      assert.match(text, /Conflit/);
      assert.ok(text.includes(current), text);
    }
    assert.equal((await record("pages", "r5")).import_md, null);
  });

  it("refuse une référence d'image inconnue sans rien changer", async () => {
    await putPage("r6");
    const read = await tool("read_page", { page_id: "r6" });
    const text = await failure("update_page", {
      page_id: "r6",
      base_version: read.version,
      markdown: read.text.replace("nautila-file:f1", "nautila-file:inconnu"),
    });
    assert.match(text, /Image inconnue : nautila-file:inconnu/);
    const block = await failure("edit_page", {
      page_id: "r6",
      base_version: read.version,
      edits: [{ old_text: "Conclusion.", new_text: "![x](nautila-block:nulle-part)" }],
    });
    assert.match(block, /nautila-block:nulle-part/);
    assert.equal((await record("pages", "r6")).import_md, null);
  });

  it("list_files dit quelle page et quelle figure utilisent chaque fichier", async () => {
    await putPage("r7");
    const files = await tool("list_files", { page_id: "r7" });
    assert.equal(files.length, 2);
    assert.equal(files[0].id, "f1");
    assert.equal(files[0].ref, "nautila-file:f1");
    assert.equal(files[0].name, "capture.png");
    assert.ok(files[0].added_at);
    assert.deepEqual(files[0].used_in, [
      { page_id: "r7", title: "Rapport", type: "image", caption: "Figure 1 : accueil" },
    ]);
    assert.equal(files[1].used_in[0].caption, "Figure 2 : liste");
    assert.equal(files[1].mime, "image/png");
    // Sans page_id : tous les fichiers, avec toutes leurs pages.
    const all = await tool("list_files", {});
    assert.ok(all.find((f) => f.id === "f1").used_in.some((u) => u.page_id === "r7"));
  });

  it("accepte un style envoyé en texte JSON", async () => {
    await putPage("r8");
    const done = await tool("update_page", {
      page_id: "r8",
      style: '{"fontSize": "11", "footer": {"center": "{page}"}}',
    });
    assert.ok(done.version);
    const edit = pending(await record("pages", "r8")).edits[0];
    assert.deepEqual(edit.style, { fontSize: 11, footer: { center: "{page}" } });
  });

  it("read_page rend les options de mise en page, et edit_page compte chaque bloc changé", async () => {
    await putPage("n1", { ydoc: nestedDoc() });
    const read = await tool("read_page", { page_id: "n1" });
    assert.ok(read.text.startsWith('<!-- sommaire: niveaux 1-2, titre "Table des matières" -->\n\n'), read.text);
    assert.match(read.text, /<!-- hors sommaire -->\n## Remerciements/);
    assert.match(read.text, /<!-- tableau: largeur 100%, colonnes 50% 15% 35% -->\n\| A \| B \| C \|/);
    assert.match(read.text, /<!-- image: ajuster 70%, flottante -->\n!\[Schéma\]/);
    assert.equal(read.text.match(/#### Point/g).length, 22);

    // Les 22 titres de niveau 4 deviennent des paragraphes en gras, en un seul appel.
    const edits = Array.from({ length: 22 }, (_, i) => ({ old_text: `#### Point ${i}\n`, new_text: `**Point ${i}**\n` }));
    edits[21] = { old_text: "#### Point 21", new_text: "**Point 21**" };
    const done = await tool("edit_page", { page_id: "n1", base_version: read.version, edits });
    assert.deepEqual(done.blocks, { kept: 8, replaced: 22, added: 0, removed: 0 });
    const reread = await tool("read_page", { page_id: "n1" });
    assert.equal(reread.text.match(/\*\*Point \d+\*\*/g).length, 22);
    assert.ok(!reread.text.includes("####"));
    // Les blocs de premier niveau qui les contenaient sont remplacés, les autres gardés.
    const patch = pending(await record("pages", "n1")).edits[0].patch;
    assert.deepEqual(patch.flatMap((op) => op.remove).sort(), ["s0", "s1", "s2", "s3"]);
  });
});
