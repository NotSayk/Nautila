// Outils communs aux tests du serveur : serveur lancé sur une base temporaire, requêtes HTTP brutes.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import zlib from "node:zlib";
import * as Y from "yjs";

const SERVER = new URL("../index.mjs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const dirs = [];
export const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "nautila-test-"));
  dirs.push(dir);
  return dir;
};
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** Lance le serveur et attend qu'il écoute ; renvoie son adresse. */
export function start(env = {}, dataFile = join(tempDir(), "test.db")) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [SERVER], {
      env: { ...process.env, PORT: "0", DATA_FILE: dataFile, NODE_NO_WARNINGS: "1", ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    proc.stderr.on("data", (d) => (err += d));
    proc.stdout.on("data", (d) => {
      out += d;
      const port = /port (\d+)/.exec(out)?.[1];
      if (port)
        resolve({
          url: `http://127.0.0.1:${port}`,
          port: Number(port),
          stop: () => new Promise((r) => (proc.on("exit", r), proc.kill())),
          logs: () => out + err,
        });
    });
    proc.on("exit", (code) => reject(new Error(`serveur arrêté (${code}) : ${out}${err}`)));
  });
}

/** Requête HTTP brute : renvoie statut, en-têtes et corps (JSON si possible). */
export function call(base, path, { method = "POST", body, token, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
    // Chemin passé tel quel (une adresse complète serait normalisée : `\` → `/`, `..` résolu).
    const { hostname, port } = new URL(base);
    const req = request(
      {
        hostname,
        port,
        path,
        method,
        headers: {
          ...(data !== undefined
            ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) }
            : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks);
          let json;
          try {
            json = JSON.parse(raw.toString("utf8"));
          } catch {
            json = undefined;
          }
          resolve({ status: res.statusCode, headers: res.headers, json, raw });
        });
      },
    );
    req.on("error", reject);
    if (data !== undefined) req.write(data);
    req.end();
  });
}

/** Flux d'une page partagée : trames reçues, statut, fin du flux. */
export function openStream(base, shareId, token) {
  const frames = [];
  const stream = { frames, status: undefined, ended: false };
  stream.ready = new Promise((resolve) => {
    const req = request(
      `${base}/api/share/${shareId}/stream`,
      { headers: { Authorization: `Bearer ${token}` } },
      (res) => {
        stream.status = res.statusCode;
        res.setEncoding("utf8");
        let buffer = "";
        res.on("data", (d) => {
          buffer += d;
          let end;
          while ((end = buffer.indexOf("\n\n")) >= 0) {
            const part = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            if (part.startsWith("data: ")) frames.push(JSON.parse(part.slice(6)));
          }
          if (frames.length > 0) resolve();
        });
        const end = () => (stream.ended = true);
        res.on("end", end);
        res.on("close", end);
        res.on("error", end);
        if (res.statusCode !== 200) resolve();
      },
    );
    req.on("error", () => ((stream.ended = true), resolve()));
    req.end();
    stream.close = () => req.destroy();
  });
  return stream;
}

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Attend qu'une condition devienne vraie (au plus `ms`). */
export async function until(check, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await wait(25);
  }
  return false;
}

export const PASSWORD = "correct-horse-battery";
export const fileRow = (id, mime, content, name = "f") => ({
  tbl: "files",
  id,
  at: Date.now(),
  data: { id, name, mime, data: Buffer.from(content).toString("base64"), created_at: 1 },
});

/** Mise à jour Yjs (base64) d'un document qui cite ces fichiers dans des images. */
export function docCiting(...fileIds) {
  const doc = new Y.Doc();
  for (const id of fileIds) {
    const el = new Y.XmlElement("image");
    el.setAttribute("url", `nautila-file:${id}`);
    doc.getXmlFragment("doc").push([el]);
  }
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
}

/** Petit PNG (1×1) intégré au document, comme le laissent certains imports. */
export const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** Document au format de l'éditeur : un blockContainer (avec son identifiant) par bloc. */
export function reportDoc(image1 = "nautila-file:f1", image2 = PNG) {
  const doc = new Y.Doc();
  const container = (id, content) => {
    const c = new Y.XmlElement("blockContainer");
    c.setAttribute("id", id);
    c.insert(0, [content]);
    return c;
  };
  const textBlock = (name, words, attrs = {}) => {
    const el = new Y.XmlElement(name);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    const t = new Y.XmlText();
    t.insert(0, words);
    el.insert(0, [t]);
    return el;
  };
  const image = (url, caption, width) => {
    const el = new Y.XmlElement("image");
    el.setAttribute("url", url);
    el.setAttribute("caption", caption);
    el.setAttribute("name", "image.png");
    if (width) el.setAttribute("previewWidth", width);
    el.setAttribute("textAlignment", "center");
    return el;
  };
  const group = new Y.XmlElement("blockGroup");
  group.insert(0, [
    container("h", textBlock("heading", "Résultats", { level: 1 })),
    container("i1", image(image1, "Figure 1 : accueil", 400)),
    container("p", textBlock("paragraph", "Le paragraphe entre deux figures.")),
    container("i2", image(image2, "Figure 2 : liste", 300)),
    container("q", textBlock("paragraph", "Conclusion.")),
  ]);
  doc.getXmlFragment("doc").insert(0, [group]);
  // Ce que le Markdown ne montre pas : un dessin, qui doit survivre aux modifications.
  doc.getArray("ink").push([{ block: "p", points: [1, 2, 3] }]);
  doc.getMap("sheet").set("layout", "a4");
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
}

/** PNG d'une seule couleur (RGB), pour reconnaître une image dans un rendu. */
export function solidPng(width, height, [r, g, b]) {
  const { crc32, deflateSync } = zlib;
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Nombre de pixels d'un PNG (8 bits, RGB ou RGBA) proches d'une couleur. */
export function countColor(png, [r, g, b], tolerance = 40) {
  let at = 8;
  let width = 0;
  let height = 0;
  let type = 0;
  const idat = [];
  while (at < png.length) {
    const len = png.readUInt32BE(at);
    const kind = png.toString("latin1", at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + len);
    if (kind === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      type = data[9];
    } else if (kind === "IDAT") idat.push(data);
    at += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const prev = Buffer.alloc(stride);
  const line = Buffer.alloc(stride);
  let count = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? line[i - bpp] : 0;
      const up = prev[i];
      const ul = i >= bpp ? prev[i - bpp] : 0;
      const p = left + up - ul;
      const pred =
        filter === 1 ? left
        : filter === 2 ? up
        : filter === 3 ? (left + up) >> 1
        : filter === 4
          ? Math.abs(p - left) <= Math.abs(p - up) && Math.abs(p - left) <= Math.abs(p - ul)
            ? left
            : Math.abs(p - up) <= Math.abs(p - ul)
              ? up
              : ul
          : 0;
      line[i] = (src[i] + pred) & 255;
    }
    for (let x = 0; x < width; x++) {
      const o = x * bpp;
      if (Math.abs(line[o] - r) + Math.abs(line[o + 1] - g) + Math.abs(line[o + 2] - b) <= tolerance) count++;
    }
    line.copy(prev);
  }
  return count;
}
