// Outils MCP qui modifient une page avec des images : références stables, edit_page, versions, list_files.
//   cd server && npm test
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { PASSWORD, PNG, call, fileRow, reportDoc, start } from "./helpers.mjs";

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
    assert.deepEqual(first.blocks, { kept: 4, replaced: 1 });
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
});
