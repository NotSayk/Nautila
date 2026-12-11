// Serveur de synchronisation de Nautila.
//
// Chaque compte possède un ensemble de « lignes » (table, identifiant, données
// JSON). Le dernier écrivain gagne, sauf pour le contenu des pages (Yjs), qui
// est fusionné. Le serveur peut aussi servir l'application web (STATIC_DIR).
import { createServer } from "node:http";
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import * as Y from "yjs";
import { applyTextEdits, blockChanges, joinChunks, planPatch } from "./pagePatch.mjs";
import {
  DOC_FONTS,
  MARKDOWN_EXTENSIONS,
  coerceStyle,
  STYLE_SCHEMA,
  pageStyle,
  styleProblems,
  themeList,
  DOC_THEMES,
} from "./docstyle.mjs";

const scrypt = promisify(scryptCallback);
const env = process.env;
const MB = 1024 * 1024;
const MINUTE = 60_000;
const DAY = 86_400_000;
/** Nombre lu dans l'environnement, ou la valeur par défaut s'il est absent ou invalide. */
const num = (value, fallback) =>
  value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : fallback;

const PORT = num(env.PORT, 8787);
const DATA_FILE = env.DATA_FILE ?? "./nautila-server.db";
const STATIC_DIR = env.STATIC_DIR ? resolve(env.STATIC_DIR) : null;
const INVITE_CODE = (env.INVITE_CODE ?? "").trim();
/** "open" : tout le monde peut créer un compte ; "invite" : avec INVITE_CODE ; "closed" : personne. */
const REGISTRATION = registrationMode();
const MAX_USER_BYTES = num(env.MAX_USER_MB, 1024) * MB;
/** Pages partagées par compte, et taille maximale du document d'une page partagée. */
const MAX_SHARES = num(env.MAX_SHARES, 200);
const MAX_SHARE_BYTES = num(env.MAX_SHARE_MB, 64) * MB;
/** Un jeton inutilisé pendant ce délai expire (l'appareil devra se reconnecter). */
const TOKEN_TTL = num(env.TOKEN_TTL_DAYS, 90) * DAY;
/** Les suppressions plus anciennes sont oubliées (0 : jamais). */
const TOMBSTONE_TTL = num(env.TOMBSTONE_DAYS, 365) * DAY;
/** Nombre de relais (Caddy, nginx…) devant le serveur : X-Forwarded-For n'est lu que s'il est défini. */
const PROXY_HOPS = /^(true|yes|on)$/i.test(env.TRUST_PROXY ?? "")
  ? 1
  : Math.max(0, Math.floor(num(env.TRUST_PROXY, 0)));
/**
 * Origines autorisées à appeler l'API depuis un navigateur. Par défaut toutes : l'API
 * s'authentifie par un jeton dans l'en-tête Authorization (jamais par cookie), donc un
 * autre site ne peut rien lire ni modifier sans ce jeton. CORS_ORIGINS restreint la liste ;
 * l'application de bureau (Tauri) reste toujours autorisée.
 */
const CORS_ORIGINS =
  !env.CORS_ORIGINS || env.CORS_ORIGINS.trim() === "*"
    ? null
    : new Set([
        ...env.CORS_ORIGINS.split(",")
          .map((o) => o.trim().replace(/\/+$/, ""))
          .filter(Boolean),
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost",
      ]);

const MAX_BODY = 48 * MB;
const AUTH_BODY = 8 * 1024;
const SMALL_BODY = 64 * 1024;
const SHARE_BODY = 16 * MB;
const MCP_BODY = 4 * MB;
const PULL_BYTES = 4 * MB;
const TABLES = new Set([
  "pages",
  "tasks",
  "cards",
  "files",
  "databases",
  "slots",
  "grades",
  "templates",
  "links",
  "page_files",
  "quizzes",
  "refs",
  "events",
  "review_log", "study_log",
  "styles",
  "settings",
]);

function registrationMode() {
  const mode = env.REGISTRATION ?? (INVITE_CODE ? "invite" : "open");
  if (!["open", "invite", "closed"].includes(mode)) {
    console.warn(`ATTENTION : REGISTRATION=${mode} n'est pas reconnu (open, invite ou closed) : inscriptions fermées.`);
    return "closed";
  }
  // Le code d'exemple de deploy/docker-compose.yml est public : il n'ouvre pas les inscriptions.
  const placeholder = ["change-moi", "change-me", "changeme"].includes(INVITE_CODE.toLowerCase());
  if (mode === "invite" && (!INVITE_CODE || placeholder)) {
    console.warn(
      "ATTENTION : INVITE_CODE est vide ou vaut encore la valeur d'exemple : inscriptions FERMÉES. " +
        "Choisis un vrai code (fichier .env ou docker-compose.yml) puis redémarre le serveur.",
    );
    return "closed";
  }
  return mode;
}

const db = new DatabaseSync(DATA_FILE);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL,
    seq INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS records (
    user_id INTEGER NOT NULL, tbl TEXT NOT NULL, id TEXT NOT NULL,
    data TEXT, at INTEGER NOT NULL, seq INTEGER NOT NULL,
    PRIMARY KEY (user_id, tbl, id)
  );
  CREATE INDEX IF NOT EXISTS records_seq ON records (user_id, seq);
  CREATE TABLE IF NOT EXISTS shares (
    id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL, title TEXT NOT NULL, ydoc TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
`);

// Migrations : chacune peut être rejouée sans effet sur une base déjà à jour.
const hasColumn = (table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
for (const [table, column, definition] of [
  ["shares", "public", "INTEGER NOT NULL DEFAULT 0"],
  ["shares", "access", "TEXT NOT NULL DEFAULT 'edit'"],
  // "session" : un appareil ; "mcp" : un connecteur IA, accepté seulement sur /mcp.
  ["tokens", "kind", "TEXT NOT NULL DEFAULT 'session'"],
  ["tokens", "last_used", "INTEGER"],
  // Secret du lien d'invitation, distinct de l'identifiant ; vide : l'identifiant seul suffit (anciens liens).
  ["shares", "invite", "TEXT"],
  // 1 : page partagée avant la table share_files ; les fichiers des participants y sont relevés à leur prochaine modification.
  ["shares", "legacy_files", "INTEGER NOT NULL DEFAULT 0"],
])
  if (!hasColumn(table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
// Les jetons d'avant l'expiration repartent d'aujourd'hui, pour ne déconnecter personne à la mise à jour.
db.prepare("UPDATE tokens SET last_used = ? WHERE last_used IS NULL").run(Date.now());
// Participants d'une page partagée. `role` vide : le participant suit le réglage général de la page.
db.exec(`
  CREATE TABLE IF NOT EXISTS share_members (
    share_id TEXT NOT NULL, user_id INTEGER NOT NULL, role TEXT, joined_at INTEGER NOT NULL,
    PRIMARY KEY (share_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS tokens_user ON tokens (user_id);
  CREATE INDEX IF NOT EXISTS shares_owner ON shares (owner_id);
  CREATE INDEX IF NOT EXISTS records_tombstones ON records (at) WHERE data IS NULL;
  -- Octets occupés par compte, tenus à jour à chaque écriture ; une ligne absente est recalculée à la demande.
  CREATE TABLE IF NOT EXISTS user_usage (user_id INTEGER PRIMARY KEY, bytes INTEGER NOT NULL);
  -- Fichiers qu'un compte a mis dans une page partagée : seuls ceux-là sont servis aux autres.
  CREATE TABLE IF NOT EXISTS share_files (
    share_id TEXT NOT NULL, file_id TEXT NOT NULL, user_id INTEGER NOT NULL,
    PRIMARY KEY (share_id, file_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
`);

/** Identifiants de fichiers cités (`nautila-file:<id>`) dans un état ou une mise à jour Yjs, au plus `max`. */
function citedFiles(bytes, max = 200) {
  const ids = new Set();
  for (const m of Buffer.from(bytes)
    .toString("latin1")
    .matchAll(/nautila-file:([\w-]{16,64})/g)) {
    ids.add(m[1]);
    if (ids.size >= max) break;
  }
  return ids;
}

// Pages partagées existantes : seuls les fichiers du propriétaire cités par le document restent servis.
if (!db.prepare("SELECT 1 FROM meta WHERE key = 'share_files'").get()) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const add = db.prepare("INSERT OR IGNORE INTO share_files (share_id, file_id, user_id) VALUES (?, ?, ?)");
    for (const share of db.prepare("SELECT id, owner_id, ydoc FROM shares").iterate())
      for (const file of citedFiles(Buffer.from(share.ydoc ?? "", "base64"), Infinity))
        add.run(share.id, file, share.owner_id);
    db.exec("UPDATE shares SET legacy_files = 1");
    db.exec("INSERT INTO meta (key, value) VALUES ('share_files', '1')");
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Lignes vivantes d'une table du compte, sans lire leur contenu complet. */
const liveRows = (tbl, columns, extra = "") =>
  db.prepare(`SELECT ${columns} FROM records WHERE user_id = ? AND tbl = '${tbl}' AND data IS NOT NULL ${extra}`);
const PAGE_COLUMNS = `id, json_extract(data, '$.title') AS title, json_extract(data, '$.kind') AS kind`;
const LIVE_PAGE = "AND json_extract(data, '$.deleted_at') IS NULL";

const q = {
  user: db.prepare("SELECT * FROM users WHERE username = ?"),
  userById: db.prepare("SELECT * FROM users WHERE id = ?"),
  addUser: db.prepare("INSERT INTO users (username, salt, hash, created_at) VALUES (?, ?, ?, ?)"),
  setPassword: db.prepare("UPDATE users SET salt = ?, hash = ? WHERE id = ?"),
  seq: db.prepare("SELECT seq FROM users WHERE id = ?"),
  addToken: db.prepare("INSERT INTO tokens (hash, user_id, created_at, kind, last_used) VALUES (?, ?, ?, ?, ?)"),
  dropToken: db.prepare("DELETE FROM tokens WHERE hash = ?"),
  touchToken: db.prepare("UPDATE tokens SET last_used = ? WHERE hash = ?"),
  byToken: db.prepare(
    `SELECT u.id, u.username, t.hash AS token_hash, t.kind AS token_kind, t.last_used AS token_used
     FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.hash = ?`,
  ),
  dropOtherTokens: db.prepare("DELETE FROM tokens WHERE user_id = ? AND hash != ?"),
  mcpTokens: db.prepare(
    `SELECT substr(hash, 1, 16) AS id, created_at, last_used FROM tokens
     WHERE user_id = ? AND kind = 'mcp' ORDER BY created_at DESC`,
  ),
  dropMcpToken: db.prepare("DELETE FROM tokens WHERE user_id = ? AND kind = 'mcp' AND substr(hash, 1, 16) = ?"),
  trimMcpTokens: db.prepare(
    `DELETE FROM tokens WHERE user_id = ? AND kind = 'mcp' AND hash NOT IN
       (SELECT hash FROM tokens WHERE user_id = ? AND kind = 'mcp' ORDER BY created_at DESC LIMIT 20)`,
  ),
  expireTokens: db.prepare("DELETE FROM tokens WHERE last_used < ?"),
  record: db.prepare("SELECT data, at FROM records WHERE user_id = ? AND tbl = ? AND id = ?"),
  put: db.prepare(
    `INSERT INTO records (user_id, tbl, id, data, at, seq) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, tbl, id) DO UPDATE SET data = excluded.data, at = excluded.at, seq = excluded.seq`,
  ),
  setSeq: db.prepare("UPDATE users SET seq = ? WHERE id = ?"),
  since: db.prepare("SELECT tbl, id, data, at, seq FROM records WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT 500"),
  after: db.prepare("SELECT 1 FROM records WHERE user_id = ? AND seq > ? LIMIT 1"),
  purgeTombstones: db.prepare("DELETE FROM records WHERE data IS NULL AND at < ?"),
  share: db.prepare("SELECT * FROM shares WHERE id = ?"),
  shareCount: db.prepare("SELECT COUNT(*) AS n FROM shares WHERE owner_id = ?"),
  addShare: db.prepare(
    "INSERT INTO shares (id, owner_id, title, ydoc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
  ),
  saveShare: db.prepare("UPDATE shares SET ydoc = ?, updated_at = ? WHERE id = ?"),
  dropShare: db.prepare("DELETE FROM shares WHERE id = ?"),
  setPublic: db.prepare("UPDATE shares SET public = ? WHERE id = ?"),
  setAccess: db.prepare("UPDATE shares SET access = ? WHERE id = ?"),
  member: db.prepare("SELECT role FROM share_members WHERE share_id = ? AND user_id = ?"),
  addMember: db.prepare(
    "INSERT OR IGNORE INTO share_members (share_id, user_id, role, joined_at) VALUES (?, ?, NULL, ?)",
  ),
  setMember: db.prepare(
    "UPDATE share_members SET role = ? WHERE share_id = ? AND user_id = ? AND (role IS NULL OR role != 'left')",
  ),
  rejoin: db.prepare("UPDATE share_members SET role = NULL WHERE share_id = ? AND user_id = ? AND role = 'left'"),
  members: db.prepare(
    `SELECT m.user_id AS id, u.username, m.role FROM share_members m JOIN users u ON u.id = m.user_id
     WHERE m.share_id = ? AND (m.role IS NULL OR m.role != 'left') ORDER BY m.joined_at`,
  ),
  dropMembers: db.prepare("DELETE FROM share_members WHERE share_id = ?"),
  // "left" : le participant a quitté la page lui-même ; il peut la rejoindre de nouveau par le lien.
  leave: db.prepare(
    `INSERT INTO share_members (share_id, user_id, role, joined_at) VALUES (?, ?, 'left', ?)
     ON CONFLICT (share_id, user_id) DO UPDATE SET role = 'left'`,
  ),
  setInvite: db.prepare("UPDATE shares SET invite = ? WHERE id = ?"),
  ownerName: db.prepare("SELECT username FROM users WHERE id = ?"),
  styleRows: db.prepare("SELECT data FROM records WHERE user_id = ? AND tbl = 'styles' AND data IS NOT NULL"),
  fileOf: db.prepare("SELECT data FROM records WHERE user_id = ? AND tbl = 'files' AND id = ? AND data IS NOT NULL"),
  hasFile: db.prepare("SELECT 1 FROM records WHERE user_id = ? AND tbl = 'files' AND id = ? AND data IS NOT NULL"),
  addShareFile: db.prepare("INSERT OR IGNORE INTO share_files (share_id, file_id, user_id) VALUES (?, ?, ?)"),
  dropShareFiles: db.prepare("DELETE FROM share_files WHERE share_id = ?"),
  dropMemberFiles: db.prepare("DELETE FROM share_files WHERE share_id = ? AND user_id = ?"),
  // Fichier d'une page partagée : seulement si le compte à qui il appartient l'a mis dans cette page,
  // et qu'il en est encore le propriétaire ou un participant.
  sharedFile: db.prepare(
    `SELECT r.data FROM share_files f
       JOIN records r ON r.user_id = f.user_id AND r.tbl = 'files' AND r.id = f.file_id AND r.data IS NOT NULL
     WHERE f.share_id = ?1 AND f.file_id = ?2 AND (f.user_id = ?3 OR f.user_id IN
       (SELECT user_id FROM share_members WHERE share_id = ?1 AND (role IS NULL OR role NOT IN ('none', 'left'))))
     ORDER BY f.user_id = ?3 DESC LIMIT 1`,
  ),
  // Ce qui compte dans l'espace d'un compte : ses lignes et les documents des pages qu'il partage (en octets).
  usage: db.prepare(
    `SELECT (SELECT COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0) FROM records WHERE user_id = ?1)
          + (SELECT COALESCE(SUM(LENGTH(ydoc)), 0) FROM shares WHERE owner_id = ?1) AS bytes`,
  ),
  usageRow: db.prepare("SELECT bytes FROM user_usage WHERE user_id = ?"),
  setUsage: db.prepare("INSERT OR REPLACE INTO user_usage (user_id, bytes) VALUES (?, ?)"),
  addUsage: db.prepare("UPDATE user_usage SET bytes = MAX(0, bytes + ?) WHERE user_id = ?"),
  tokenAlive: db.prepare("SELECT last_used FROM tokens WHERE hash = ?"),
  otherMcp: db.prepare("SELECT COUNT(*) AS n FROM tokens WHERE user_id = ? AND hash != ? AND kind = 'mcp'"),
  page: db.prepare("SELECT data FROM records WHERE user_id = ? AND tbl = 'pages' AND id = ? AND data IS NOT NULL"),
  pageList: liveRows(
    "pages",
    `${PAGE_COLUMNS}, json_extract(data, '$.parent_id') AS parent_id, json_extract(data, '$.updated_at') AS updated_at, json_extract(data, '$.layout') AS layout`,
    LIVE_PAGE,
  ),
  pageTexts: liveRows("pages", `${PAGE_COLUMNS}, json_extract(data, '$.body') AS body`, LIVE_PAGE),
  cardsOf: liveRows(
    "cards",
    "json_extract(data, '$.front') AS front, json_extract(data, '$.back') AS back",
    "AND json_extract(data, '$.page_id') = ?",
  ),
  tasks: liveRows("tasks", "data"),
  fileList: liveRows(
    "files",
    `id, json_extract(data, '$.name') AS name, json_extract(data, '$.mime') AS mime,
     LENGTH(json_extract(data, '$.data')) AS size, json_extract(data, '$.created_at') AS created_at`,
  ),
  livePages: liveRows("pages", "data", LIVE_PAGE),
};

/**
 * Octets occupés par un compte. Le compteur est tenu à jour à chaque écriture ; il n'est calculé
 * en entier qu'une fois par compte (premier appel après la mise à jour du serveur).
 */
function usageOf(userId) {
  const row = q.usageRow.get(userId);
  if (row) return row.bytes;
  const { bytes } = q.usage.get(userId);
  q.setUsage.run(userId, bytes);
  return bytes;
}
/** Ajoute (ou retire) des octets au compteur ; sans compteur, rien à faire : le calcul complet les comptera. */
const addUsage = (userId, delta) => void (delta && q.addUsage.run(delta, userId));
const byteLength = (s) => (s == null ? 0 : Buffer.byteLength(s));

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const sha = (s) => createHash("sha256").update(s).digest("hex");
const hashPassword = (password, salt) => limitedScrypt(password, salt);
/** Comparaison en temps constant de deux chaînes quelconques. */
const safeEqual = (a, b) =>
  timingSafeEqual(createHash("sha256").update(String(a)).digest(), createHash("sha256").update(String(b)).digest());

function issueToken(userId, kind = "session") {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  q.addToken.run(sha(token), userId, now, kind, now);
  return token;
}

/** Compteurs par fenêtre fixe, tenus en mémoire et purgés régulièrement. */
class Counter {
  constructor(window, max) {
    this.window = window;
    this.max = max;
    this.map = new Map();
  }
  entry(key, now) {
    const entry = this.map.get(key);
    return entry && now - entry.start < this.window ? entry : null;
  }
  /** Vrai si la clé a atteint son plafond sur la fenêtre en cours. */
  over(key, now = Date.now()) {
    return (this.entry(key, now)?.count ?? 0) >= this.max;
  }
  hit(key, now = Date.now()) {
    const entry = this.entry(key, now);
    if (entry) entry.count++;
    else {
      if (this.map.size > 100_000) this.purge(now);
      this.map.set(key, { start: now, count: 1 });
    }
  }
  /** Compte un passage ; faux si le plafond est dépassé. */
  take(key, now = Date.now()) {
    this.hit(key, now);
    return this.entry(key, now).count <= this.max;
  }
  /** Annule un passage compté d'avance (essai finalement réussi). */
  undo(key, now = Date.now()) {
    const entry = this.entry(key, now);
    if (entry && entry.count > 0) entry.count--;
  }
  clear(key) {
    this.map.delete(key);
  }
  purge(now = Date.now()) {
    for (const [key, entry] of this.map) if (now - entry.start >= this.window) this.map.delete(key);
  }
}

// Essais de mot de passe, par adresse et par identifiant : chaque essai est compté AVANT le calcul
// (des essais simultanés ne passent pas entre le contrôle et le comptage), puis rendu s'il réussit.
const ipFailures = new Counter(15 * MINUTE, num(env.LOGIN_MAX_PER_IP, 30));
const userFailures = new Counter(15 * MINUTE, num(env.LOGIN_MAX_PER_USER, 10));
const publicHits = new Counter(MINUTE, num(env.PUBLIC_MAX_PER_MINUTE, 600));
const mcpHits = new Counter(MINUTE, num(env.MCP_MAX_PER_MINUTE, 240));
/** Messages de présence (curseurs) par connexion à une page partagée. */
const awarenessHits = new Counter(10_000, 40);
const COUNTERS = [ipFailures, userFailures, publicHits, mcpHits, awarenessHits];

function guard(ip, username) {
  if (ipFailures.over(ip) || (username && userFailures.over(username))) throw new HttpError(429, "too many attempts");
}
function failed(ip, username) {
  ipFailures.hit(ip);
  if (username) userFailures.hit(username);
}

/**
 * Clé d'adresse pour les compteurs : une adresse IPv4 telle quelle, une adresse IPv6 réduite à son
 * préfixe /64 (un abonné en reçoit généralement un entier, il ne doit pas multiplier ses essais).
 */
function ipKey(ip) {
  const s = String(ip ?? "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .split("%")[0];
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (v4) return v4[1];
  if (!s.includes(":") || !/^[0-9a-f:.]+$/.test(s)) return s;
  const [head, tail, extra] = s.split("::");
  if (extra !== undefined) return s;
  const left = head ? head.split(":") : [];
  const right = tail === undefined ? [] : tail ? tail.split(":") : [];
  const groups =
    tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${groups
    .slice(0, 4)
    .map((g) => (parseInt(g, 16) || 0).toString(16))
    .join(":")}::/64`;
}

/** Calculs scrypt en cours par compte, et file d'attente globale (le calcul occupe un fil du pool de libuv). */
const SCRYPT_MAX = Math.max(1, num(env.SCRYPT_CONCURRENCY, 4));
const SCRYPT_QUEUE = 64;
const SCRYPT_PER_USER = 2;
let scryptRunning = 0;
const scryptWaiting = [];
const scryptByUser = new Map();

async function limitedScrypt(password, salt) {
  if (scryptRunning >= SCRYPT_MAX) {
    if (scryptWaiting.length >= SCRYPT_QUEUE) throw new HttpError(503, "server busy");
    await new Promise((resolve) => scryptWaiting.push(resolve));
  } else scryptRunning++;
  try {
    return await scrypt(password, salt, 64);
  } finally {
    // La place passe directement au suivant de la file, sinon elle est libérée.
    const next = scryptWaiting.shift();
    if (next) next();
    else scryptRunning--;
  }
}

/** Réserve un calcul de mot de passe pour un compte ; refuse au-delà de SCRYPT_PER_USER simultanés. */
async function perUser(username, run) {
  const running = scryptByUser.get(username) ?? 0;
  if (running >= SCRYPT_PER_USER) throw new HttpError(429, "too many attempts");
  scryptByUser.set(username, running + 1);
  try {
    return await run();
  } finally {
    const left = (scryptByUser.get(username) ?? 1) - 1;
    if (left > 0) scryptByUser.set(username, left);
    else scryptByUser.delete(username);
  }
}

const USERNAME = /^[a-z0-9._-]{3,32}$/;
function credentials(body) {
  const username = String(body.username ?? "")
    .trim()
    .toLowerCase();
  const password = String(body.password ?? "");
  if (!USERNAME.test(username)) throw new HttpError(400, "invalid username");
  if (password.length < 8 || password.length > 200) throw new HttpError(400, "invalid password");
  return { username, password };
}

const COMMON_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "motdepasse",
  "motdepasse1",
  "12345678",
  "123456789",
  "1234567890",
  "87654321",
  "azertyui",
  "azertyuiop",
  "azerty123",
  "qwertyui",
  "qwertyuiop",
  "qwerty123",
  "abcdefgh",
  "abc12345",
  "iloveyou",
  "jetaime1",
  "bonjour1",
  "bonjour123",
  "soleil123",
  "nautila1",
  "nautila123",
]);
/** Mot de passe trop facile à deviner : refusé à l'inscription et au changement (pas à la connexion). */
function weakPassword(username, password) {
  const lower = password.toLowerCase();
  return (
    new Set(password).size < 4 ||
    COMMON_PASSWORDS.has(lower) ||
    lower === username ||
    (username.length >= 4 && lower.includes(username))
  );
}

async function register(body, ip) {
  if (REGISTRATION === "closed") throw new HttpError(403, "registration closed");
  guard(ip);
  if (REGISTRATION === "invite" && !safeEqual(String(body.invite ?? "").trim(), INVITE_CODE)) {
    failed(ip);
    throw new HttpError(403, "invalid invite");
  }
  const { username, password } = credentials(body);
  if (weakPassword(username, password)) throw new HttpError(400, "weak password");
  if (q.user.get(username)) {
    failed(ip);
    throw new HttpError(409, "username taken");
  }
  const salt = randomBytes(16).toString("hex");
  const hash = (await hashPassword(password, salt)).toString("hex");
  let id;
  try {
    id = Number(q.addUser.run(username, salt, hash, Date.now()).lastInsertRowid);
  } catch {
    throw new HttpError(409, "username taken"); // créé entre-temps par une requête concurrente
  }
  return { token: issueToken(id), username };
}

// Sel et empreinte factices : un identifiant inconnu coûte le même calcul qu'un vrai.
const DUMMY_SALT = randomBytes(16).toString("hex");
const DUMMY_HASH = randomBytes(64);

/** Vérifie un mot de passe ; la réponse et le temps de calcul ne dépendent pas de l'existence du compte. */
async function checkPassword(user, password) {
  const hash = await hashPassword(password, user?.salt ?? DUMMY_SALT);
  const expected = user ? Buffer.from(user.hash, "hex") : DUMMY_HASH;
  return expected.length === hash.length && timingSafeEqual(hash, expected) && !!user;
}

async function login(body, ip) {
  const { username, password } = credentials(body);
  guard(ip, username);
  // Compté avant le calcul, dans le même tour synchrone que le contrôle.
  failed(ip, username);
  const user = q.user.get(username);
  if (!(await perUser(username, () => checkPassword(user, password)))) throw new HttpError(401, "bad credentials");
  userFailures.clear(username);
  ipFailures.undo(ip);
  return { token: issueToken(user.id), username };
}

/** Change le mot de passe et ferme toutes les autres sessions (appareils et jetons MCP). */
async function changePassword(auth, body, ip) {
  const { user } = auth;
  guard(ip, user.username);
  const current = String(body.current ?? "").slice(0, 200);
  const password = String(body.password ?? "");
  if (password.length < 8 || password.length > 200) throw new HttpError(400, "invalid password");
  if (weakPassword(user.username, password)) throw new HttpError(400, "weak password");
  failed(ip, user.username);
  // Pas 401 : l'appareil reste connecté, seul l'ancien mot de passe est faux.
  if (!(await perUser(user.username, () => checkPassword(q.userById.get(user.id), current))))
    throw new HttpError(403, "bad credentials");
  userFailures.undo(user.username);
  ipFailures.undo(ip);
  const salt = randomBytes(16).toString("hex");
  q.setPassword.run(salt, (await hashPassword(password, salt)).toString("hex"), user.id);
  const { changes } = q.dropOtherTokens.run(user.id, auth.hash);
  closeRevokedStreams();
  return { ok: true, revoked: Number(changes) };
}

const b64 = (s) => new Uint8Array(Buffer.from(s, "base64"));
/** Vrai si la chaîne est un état ou une mise à jour Yjs lisible. */
function validUpdate(base64) {
  try {
    Y.decodeUpdate(b64(base64));
    return true;
  } catch {
    return false;
  }
}

/** Fusionne deux états Yjs ; renvoie `existing` tel quel si `incoming` n'apporte rien (ou est illisible). */
function mergeDocs(existing, incoming) {
  if (!incoming || incoming === existing) return existing;
  if (!existing) return incoming;
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, b64(existing));
  } catch {
    return incoming; // version enregistrée illisible : la nouvelle la remplace
  }
  const before = Y.encodeStateAsUpdate(doc);
  try {
    Y.applyUpdate(doc, b64(incoming));
  } catch {
    return existing;
  }
  const after = Y.encodeStateAsUpdate(doc);
  return Buffer.compare(before, after) === 0 ? existing : Buffer.from(after).toString("base64");
}

/** Écrit des lignes du compte en une transaction, avec des numéros de séquence lus dans celle-ci. */
function transaction(userId, write) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const start = q.seq.get(userId).seq;
    let seq = start;
    const result = write(() => ++seq);
    if (seq !== start) q.setSeq.run(seq, userId);
    db.exec("COMMIT");
    return { result, seq };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/**
 * Ligne reçue, complétée des champs qu'elle n'a pas et que la version enregistrée a : un appareil
 * plus ancien ne connaît pas les colonnes récentes (icône colorée…) et ne doit pas les effacer pour
 * les autres. Un champ vidé exprès arrive à `null`, il n'est donc pas concerné. Les champs reçus
 * gardent leur ordre, pour que la ligne enregistrée reste identique à celle envoyée quand rien ne manque.
 */
function keepUnknown(data, current) {
  if (!current || typeof current !== "object" || Array.isArray(current)) return data;
  const out = { ...data };
  for (const [key, value] of Object.entries(current)) if (!(key in out)) out[key] = value;
  return out;
}

function sync(user, body) {
  const since = Number(body.since) || 0;
  // Une seule fois chaque ligne (la dernière envoyée) : sinon un lot répétant mille fois une grosse
  // page ferait relire et refusionner son document mille fois, serveur bloqué pendant ce temps.
  const latest = new Map();
  for (const c of Array.isArray(body.changes) ? body.changes : []) latest.set(`${c?.tbl}\u0000${c?.id}`, c);
  const changes = [...latest.values()];
  const now = Date.now();
  /** Lignes enregistrées telles que reçues : inutile de les renvoyer à l'expéditeur. */
  const echoed = new Set();

  const { seq } = transaction(user.id, (next) => {
    let added = 0;
    for (const c of changes) {
      if (!TABLES.has(c?.tbl) || typeof c.id !== "string" || !c.id || c.id.length > 300)
        throw new HttpError(400, "invalid change");
      if (c.data !== null && (typeof c.data !== "object" || Array.isArray(c.data)))
        throw new HttpError(400, "invalid change");
      // Une horloge en avance ne doit pas verrouiller une ligne dans le futur.
      const at = Math.min(Number(c.at) || 0, now + 5 * MINUTE);
      const existing = q.record.get(user.id, c.tbl, c.id);
      let data = c.data;
      let stamp = at;

      if (c.tbl === "pages" && data && existing?.data) {
        const current = JSON.parse(existing.data);
        const ydoc = mergeDocs(current.ydoc ?? null, data.ydoc ?? null);
        data =
          at >= existing.at ? keepPendingEdits(current, { ...keepUnknown(data, current), ydoc }) : { ...current, ydoc };
        stamp = Math.max(at, existing.at);
      } else if (existing && at < existing.at) continue;
      else if (data && existing?.data) data = keepUnknown(data, JSON.parse(existing.data));

      const json = data === null ? null : JSON.stringify(data);
      if (existing && existing.data === json && existing.at === stamp) continue;
      added += byteLength(json) - byteLength(existing?.data);
      const seq = next();
      q.put.run(user.id, c.tbl, c.id, json, stamp, seq);
      if (json === (c.data === null ? null : JSON.stringify(c.data))) echoed.add(seq);
    }
    // Compteur mis à jour dans la transaction : annulé avec elle si le quota est dépassé.
    addUsage(user.id, added);
    if (added > 0 && usageOf(user.id) > MAX_USER_BYTES) throw new HttpError(413, "quota exceeded");
  });

  const out = [];
  let bytes = 0;
  let cursor = since;
  let more = false;
  // Lu ligne à ligne : un lot de gros fichiers n'est pas chargé en mémoire d'un coup.
  for (const row of q.since.iterate(user.id, since)) {
    if (bytes > PULL_BYTES) {
      more = true;
      break;
    }
    cursor = row.seq;
    if (echoed.has(row.seq)) continue;
    bytes += row.data?.length ?? 0;
    out.push({ tbl: row.tbl, id: row.id, data: row.data === null ? null : JSON.parse(row.data), at: row.at });
  }
  if (!more && cursor < seq && q.after.get(user.id, cursor)) more = true;
  // `tables` : ce que ce serveur accepte, pour qu'un appareil plus récent garde le reste pour lui.
  return { seq: cursor, changes: out, more, tables: [...TABLES] };
}

// ---------- Pages partagées en direct ----------
// Une page partagée est un document Yjs tenu en mémoire tant que quelqu'un
// l'a ouverte. Toute personne connectée qui possède son lien (identifiant de
// 128 bits aléatoires, plus le secret d'invitation s'il a été régénéré) peut la
// rejoindre ; le propriétaire décide qui peut modifier.
const rooms = new Map();
/** Flux ouverts par compte, pour qu'un seul compte ne puisse pas épuiser les connexions. */
const streams = new Map();
const MAX_STREAMS = 40;
/** Au-delà de ce volume en attente d'envoi, un flux qui ne lit plus est fermé. */
const STREAM_BUFFER = 1 * MB;
/** Mémoire des salles qu'un même compte peut faire ouvrir (documents chargés à sa demande). */
const MAX_OPEN_BYTES = num(env.MAX_OPEN_SHARES_MB, 256) * MB;
/** Salles ouvertes à la demande de chaque compte. */
const openedBy = new Map();
/** Taille maximale d'un message de présence (curseur), en base64. */
const AWARENESS_MAX = 4096;
/** Pages traitées par /api/shares/state, et volume de documents lus par requête. */
const STATE_ENTRIES = 300;
const STATE_BYTES = 64 * MB;
let roomSerial = 0;

/** Format des identifiants de partage et des secrets d'invitation (16 octets aléatoires en base64url). */
const SHARE_ID = /^[\w-]{16,64}$/;
const invited = (share, invite) => !share.invite || (typeof invite === "string" && safeEqual(invite, share.invite));

/**
 * Droit d'un compte sur une page partagée : "owner", "edit", "view" ou "none" (retiré, parti, ou
 * sans le secret d'invitation). Le réglage propre au participant l'emporte sur le réglage général.
 * `join: "link"` : le compte rejoint par le lien (secret vérifié), même s'il était parti ;
 * `join: "open"` : l'ouverture du flux inscrit un compte jamais vu, si la page n'a pas de secret
 * (participants arrivés avant la liste des participants).
 */
function roleOf(share, user, { join, invite } = {}) {
  if (share.owner_id === user.id) return "owner";
  let member = q.member.get(share.id, user.id);
  if (join === "link" && (!member || member.role === "left") && invited(share, invite)) {
    if (member) q.rejoin.run(share.id, user.id);
    else q.addMember.run(share.id, user.id, Date.now());
    member = { role: null };
  } else if (join === "open" && !member && !share.invite) {
    q.addMember.run(share.id, user.id, Date.now());
    member = { role: null };
  }
  // Page sans secret : comme avant, l'identifiant suffit.
  if (!member) return share.invite ? "none" : share.access;
  if (member.role === "left") return "none";
  return member.role ?? share.access;
}

/** Vérifie le droit d'un compte ; refuse s'il a été retiré, ou s'il ne peut que lire quand `write` est demandé. */
function shareAccess(id, user, { write = false, join, invite } = {}) {
  const share = q.share.get(id);
  if (!share) throw new HttpError(404, "share not found");
  const role = roleOf(share, user, { join, invite });
  if (role === "none" || (write && role === "view")) throw new HttpError(403, "forbidden");
  return { share, role };
}

/** Page partagée dont `user` est le propriétaire. */
function ownedShare(id, user) {
  const share = q.share.get(id);
  if (!share) throw new HttpError(404, "share not found");
  if (share.owner_id !== user.id) throw new HttpError(403, "forbidden");
  return share;
}

/** Vrai si le jeton existe encore et n'a pas expiré ; un flux ouvert compte comme une utilisation. */
function tokenAlive(hash, now = Date.now()) {
  const row = q.tokenAlive.get(hash);
  if (!row || (TOKEN_TTL > 0 && now - (row.last_used ?? 0) > TOKEN_TTL)) return false;
  if (now - (row.last_used ?? 0) > 60 * MINUTE) q.touchToken.run(now, hash);
  return true;
}

/** Envoie une trame à un flux ; ferme celui qui ne lit plus (trop de données en attente). */
function push(client, frame) {
  if (client.closed) return;
  client.res.write(frame);
  // Coupé net : avec une simple fin de réponse, les données en attente resteraient en mémoire.
  if (client.res.writableLength > (client.limit ?? STREAM_BUFFER)) client.close(true);
}

/** Ferme les flux dont le jeton n'existe plus (déconnexion, mot de passe changé, jeton révoqué ou expiré). */
function closeRevokedStreams() {
  const now = Date.now();
  for (const room of [...rooms.values()])
    for (const client of [...room.clients.values()]) if (!tokenAlive(client.hash, now)) client.close();
}

/** Annonce à chaque participant connecté son droit actuel, et coupe ceux qui ont été retirés. */
function refreshRoles(id) {
  const room = rooms.get(id);
  const share = q.share.get(id);
  if (!room || !share) return;
  for (const client of [...room.clients.values()]) {
    client.role = roleOf(share, client.user);
    push(client, `data: ${JSON.stringify({ type: "role", role: client.role })}\n\n`);
    if (client.role === "none") client.close();
  }
}

function openRoom(share, user) {
  let room = rooms.get(share.id);
  if (!room) {
    const mine = openedBy.get(user.id) ?? new Set();
    let bytes = share.ydoc?.length ?? 0;
    for (const id of mine) bytes += rooms.get(id)?.bytes ?? 0;
    if (bytes > MAX_OPEN_BYTES) throw new HttpError(429, "too many open shares");
    const doc = new Y.Doc();
    if (share.ydoc) Y.applyUpdate(doc, b64(share.ydoc));
    room = {
      id: share.id,
      /** Numéro de la salle et de sa version : clé des caches dérivés du document. */
      serial: ++roomSerial,
      version: 0,
      owner: share.owner_id,
      opener: user.id,
      doc,
      clients: new Map(),
      /** Présences annoncées : identifiant Yjs du client → connexion qui l'a annoncé, et son horloge. */
      awareness: new Map(),
      dirty: false,
      deleted: false,
      timer: null,
      /** Taille approchée du document en mémoire, et taille de la version enregistrée (base64). */
      bytes: share.ydoc?.length ?? 0,
      stored: share.ydoc?.length ?? 0,
      /** Page partagée avant share_files : comptes dont les fichiers déjà cités ont été relevés. */
      legacyFiles: !!share.legacy_files,
      scanned: new Set(),
      used: 0,
    };
    rooms.set(share.id, room);
    mine.add(share.id);
    openedBy.set(user.id, mine);
  }
  room.used = Date.now();
  return room;
}

function persistRoom(room) {
  clearTimeout(room.timer);
  room.timer = null;
  if (!room.dirty || room.deleted) return;
  room.dirty = false;
  const ydoc = Buffer.from(Y.encodeStateAsUpdate(room.doc)).toString("base64");
  addUsage(room.owner, ydoc.length - room.stored);
  room.bytes = room.stored = ydoc.length;
  q.saveShare.run(ydoc, Date.now(), room.id);
}

function closeRoom(room) {
  persistRoom(room);
  if (rooms.get(room.id) === room) rooms.delete(room.id);
  const mine = openedBy.get(room.opener);
  mine?.delete(room.id);
  if (mine?.size === 0) openedBy.delete(room.opener);
}

function broadcast(room, except, event) {
  const frame = `data: ${JSON.stringify(event)}\n\n`;
  for (const [conn, client] of [...room.clients]) if (conn !== except) push(client, frame);
}

/** Note les fichiers que ce compte cite dans ce qu'il vient d'écrire : il accepte de les montrer aux participants. */
function registerFiles(shareId, userId, bytes) {
  for (const file of citedFiles(bytes)) q.addShareFile.run(shareId, file, userId);
}

function createShare(user, body) {
  if (q.shareCount.get(user.id).n >= MAX_SHARES) throw new HttpError(403, "too many shares");
  const ydoc = typeof body.ydoc === "string" && body.ydoc ? body.ydoc : null;
  if (ydoc && !validUpdate(ydoc)) throw new HttpError(400, "invalid update");
  if (ydoc && ydoc.length > MAX_SHARE_BYTES) throw new HttpError(413, "share too large");
  if (usageOf(user.id) + (ydoc?.length ?? 0) > MAX_USER_BYTES) throw new HttpError(413, "quota exceeded");
  const id = randomBytes(16).toString("base64url");
  const now = Date.now();
  q.addShare.run(id, user.id, String(body.title ?? "").slice(0, 300), ydoc, now, now);
  addUsage(user.id, ydoc?.length ?? 0);
  if (ydoc) registerFiles(id, user.id, b64(ydoc));
  return { id };
}

function deleteShare(share) {
  const room = rooms.get(share.id);
  if (room) {
    room.deleted = true;
    broadcast(room, null, { type: "closed" });
    for (const client of [...room.clients.values()]) client.close();
    closeRoom(room);
  }
  docCache.delete(share.id);
  addUsage(share.owner_id, -(share.ydoc?.length ?? 0));
  q.dropShare.run(share.id);
  q.dropMembers.run(share.id);
  q.dropShareFiles.run(share.id);
}

function shareStream(room, req, res, auth, role, headers) {
  const { user, hash } = auth;
  const open = streams.get(user.id) ?? 0;
  if (open >= MAX_STREAMS) throw new HttpError(429, "too many streams");
  streams.set(user.id, open + 1);
  const conn = randomBytes(8).toString("hex");
  res.writeHead(200, {
    ...headers,
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
  });
  let beat;
  const cleanup = () => {
    if (client.closed) return;
    client.closed = true;
    clearInterval(beat);
    const left = (streams.get(user.id) ?? 1) - 1;
    if (left > 0) streams.set(user.id, left);
    else streams.delete(user.id);
    room.clients.delete(conn);
    releaseAwareness(room, conn);
    room.used = Date.now();
    broadcast(room, null, { type: "peers", peers: room.clients.size });
    if (room.clients.size === 0) closeRoom(room);
  };
  const client = {
    res,
    user,
    /** Empreinte du jeton qui a ouvert le flux : il est fermé dès que ce jeton disparaît. */
    hash,
    role,
    closed: false,
    close(hard = false) {
      cleanup();
      if (hard) res.destroy();
      else res.end();
    },
  };
  const state = Buffer.from(Y.encodeStateAsUpdate(room.doc)).toString("base64");
  room.clients.set(conn, client);
  const sync = `data: ${JSON.stringify({ type: "sync", conn, update: state, peers: room.clients.size, role })}\n\n`;
  // Le document entier part d'un coup : il ne compte pas dans la limite d'attente, sinon une page
  // de plus de STREAM_BUFFER serait coupée dès l'ouverture. La limite normale revient une fois envoyé.
  client.limit = STREAM_BUFFER + Buffer.byteLength(sync);
  push(client, sync);
  if (!res.writableNeedDrain) client.limit = STREAM_BUFFER;
  else res.once("drain", () => (client.limit = STREAM_BUFFER));
  broadcast(room, conn, { type: "peers", peers: room.clients.size });
  // Battement : garde la connexion ouverte et revérifie le jeton (révoqué ou expiré entre-temps).
  beat = setInterval(() => (tokenAlive(hash) ? push(client, ": ping\n\n") : client.close()), 25_000);
  req.on("close", cleanup);
  res.on("close", cleanup);
}

/** Document d'une page partagée : celui de la salle ouverte, sinon la dernière version enregistrée. */
function shareDoc(share) {
  const room = rooms.get(share.id);
  if (room) return room.doc;
  const doc = new Y.Doc();
  if (share.ydoc) Y.applyUpdate(doc, b64(share.ydoc));
  return doc;
}

/**
 * Données dérivées du document d'une page partagée (texte, état encodé), gardées en cache
 * tant que le document ne change pas : par version de la salle ouverte, sinon par date d'enregistrement.
 */
const docCache = new Map();
function cachedDoc(share, field, compute) {
  const room = rooms.get(share.id);
  const key = room ? `r${room.serial}.${room.version}` : `d${share.updated_at}`;
  let entry = docCache.get(share.id);
  if (entry?.key !== key) {
    if (docCache.size > 200) docCache.clear();
    entry = { key };
    docCache.set(share.id, entry);
  }
  return (entry[field] ??= compute());
}
const shareText = (share) => cachedDoc(share, "text", () => shareDoc(share).getXmlFragment("doc").toString());
/** État complet du document, en base64 (page publique). */
const shareState = (share) =>
  rooms.has(share.id)
    ? cachedDoc(share, "state", () => Buffer.from(Y.encodeStateAsUpdate(rooms.get(share.id).doc)).toString("base64"))
    : share.ydoc;

/** Vrai si le document de la page cite ce fichier (identifiant entier, pas un simple fragment). */
const citesFile = (share, fileId) =>
  fileId.length >= 16 && new RegExp(`(?<![\\w-])${fileId}(?![\\w-])`).test(shareText(share));

/**
 * État des pages partagées d'un appareil, pour les mettre à jour sans les ouvrir :
 * pour chacune, ce qui manque à l'appareil (d'après son vecteur d'état) et le vecteur
 * d'état du serveur, qui lui permet d'envoyer en retour ce que le serveur n'a pas.
 * Chaque page n'est traitée qu'une fois ; au-delà de STATE_BYTES lus, les suivantes sont omises
 * (l'appareil, qui les envoie dans un ordre aléatoire, les reprendra à une prochaine synchronisation).
 */
function sharesState(user, body) {
  const wanted = new Map();
  for (const entry of Array.isArray(body.shares) ? body.shares : []) {
    const id = entry?.id;
    if (typeof id !== "string" || !SHARE_ID.test(id) || wanted.has(id)) continue;
    wanted.set(id, entry.sv);
    if (wanted.size >= STATE_ENTRIES) break;
  }
  let budget = STATE_BYTES;
  const shares = [];
  for (const [id, sv] of wanted) {
    const share = q.share.get(id);
    if (!share) {
      shares.push({ id, role: "gone" });
      continue;
    }
    const role = roleOf(share, user);
    if (role === "none") {
      shares.push({ id, role });
      continue;
    }
    const room = rooms.get(id);
    const size = room ? room.bytes : (share.ydoc?.length ?? 0);
    if (size > budget && shares.length > 0) continue;
    budget -= size;
    let vector;
    try {
      vector = typeof sv === "string" && sv ? b64(sv) : undefined;
      if (vector) Y.decodeStateVector(vector);
    } catch {
      vector = undefined;
    }
    try {
      // Document fermé : calculé sur la version enregistrée, sans le reconstruire en mémoire.
      const stored = room ? null : share.ydoc ? b64(share.ydoc) : Y.encodeStateAsUpdate(new Y.Doc());
      const update = room ? Y.encodeStateAsUpdate(room.doc, vector) : vector ? Y.diffUpdate(stored, vector) : stored;
      const state = room ? Y.encodeStateVector(room.doc) : Y.encodeStateVectorFromUpdate(stored);
      shares.push({
        id,
        role,
        update: Buffer.from(update).toString("base64"),
        sv: Buffer.from(state).toString("base64"),
      });
    } catch {
      shares.push({ id, role }); // version enregistrée illisible : rien à transmettre
    }
  }
  return { shares };
}

function shareUpdate(room, body, user) {
  if (typeof body.update !== "string") throw new HttpError(400, "invalid update");
  if (room.bytes + body.update.length > MAX_SHARE_BYTES) throw new HttpError(413, "share too large");
  // Le compteur du propriétaire est à jour : vérifié à chaque modification (avec ce qui n'est pas encore enregistré).
  if (usageOf(room.owner) + Math.max(0, room.bytes - room.stored) > MAX_USER_BYTES)
    throw new HttpError(413, "quota exceeded");
  const update = b64(body.update);
  try {
    Y.decodeUpdate(update);
  } catch {
    throw new HttpError(400, "invalid update");
  }
  Y.applyUpdate(room.doc, update);
  const now = Date.now();
  room.bytes += body.update.length;
  room.version++;
  room.dirty = true;
  room.used = now;
  room.timer ??= setTimeout(() => persistRoom(room), 3000);
  registerFiles(room.id, user.id, update);
  // Page partagée avant share_files : à la première modification d'un compte, ses fichiers déjà cités sont relevés.
  if (room.legacyFiles && !room.scanned.has(user.id)) {
    room.scanned.add(user.id);
    for (const file of citedFiles(Y.encodeStateAsUpdate(room.doc), Infinity))
      if (q.hasFile.get(user.id, file)) q.addShareFile.run(room.id, file, user.id);
  }
  // Seule une connexion de ce compte peut être exclue de l'envoi (c'est la sienne, qui a déjà la modification).
  const conn = typeof body.conn === "string" && room.clients.get(body.conn)?.user.id === user.id ? body.conn : null;
  broadcast(room, conn, { type: "update", update: body.update });
  return { ok: true };
}

/** Lit un message de présence (format y-protocols) : [{ clientID, clock, state }] ; lève une erreur s'il est mal formé. */
function readAwareness(bytes) {
  let pos = 0;
  const uint = () => {
    let n = 0;
    for (let unit = 1; ; unit *= 128) {
      if (pos >= bytes.length || unit > 2 ** 49) throw new Error("awareness");
      const b = bytes[pos++];
      n += (b & 127) * unit;
      if (b < 128) return n;
    }
  };
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  const entries = [];
  for (let count = uint(); count > 0; count--) {
    if (entries.length >= 8) throw new Error("awareness");
    const clientID = uint();
    const clock = uint();
    const length = uint();
    if (pos + length > bytes.length) throw new Error("awareness");
    const state = JSON.parse(utf8.decode(bytes.subarray(pos, pos + length)));
    pos += length;
    if (state !== null && (typeof state !== "object" || Array.isArray(state))) throw new Error("awareness");
    entries.push({ clientID, clock, state });
  }
  if (pos !== bytes.length) throw new Error("awareness");
  return entries;
}

function writeAwareness(entries) {
  const out = [];
  const uint = (n) => {
    for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128);
    out.push(n);
  };
  uint(entries.length);
  for (const { clientID, clock, state } of entries) {
    uint(clientID);
    uint(clock);
    const json = Buffer.from(JSON.stringify(state));
    uint(json.length);
    for (const b of json) out.push(b);
  }
  return Buffer.from(out).toString("base64");
}

/**
 * Relaie la présence (curseur, nom) d'un participant. Chaque identifiant Yjs appartient à la
 * connexion qui l'a annoncé en premier : personne ne peut déplacer le curseur d'un autre. Le nom
 * affiché est celui du compte ; un lecteur annonce sa présence, sans curseur ni autre donnée.
 */
function relayAwareness(room, user, role, body) {
  const { conn, update } = body;
  if (typeof update !== "string" || update.length > AWARENESS_MAX) throw new HttpError(413, "awareness too large");
  const client = typeof conn === "string" ? room.clients.get(conn) : undefined;
  if (!client || client.user.id !== user.id) return; // pas de flux ouvert par ce compte : personne à qui l'attribuer
  if (!awarenessHits.take(conn)) throw new HttpError(429, "too many requests");
  let entries;
  try {
    entries = readAwareness(b64(update));
  } catch {
    throw new HttpError(400, "invalid awareness");
  }
  const kept = [];
  for (const { clientID, clock, state } of entries) {
    const claim = room.awareness.get(clientID);
    if (claim ? claim.conn !== conn : [...room.awareness.values()].filter((c) => c.conn === conn).length >= 2) continue;
    room.awareness.set(clientID, { conn, clock });
    let clean = state;
    if (state) {
      const color =
        typeof state.user?.color === "string" && state.user.color.length <= 32 ? state.user.color : undefined;
      clean = { ...(role === "view" ? {} : state), user: { name: user.username, color } };
    }
    kept.push({ clientID, clock, state: clean });
  }
  if (kept.length > 0) broadcast(room, conn, { type: "awareness", update: writeAwareness(kept) });
}

/** Retire la présence d'une connexion fermée, pour que son curseur disparaisse chez les autres. */
function releaseAwareness(room, conn) {
  const gone = [];
  for (const [clientID, claim] of room.awareness)
    if (claim.conn === conn) {
      room.awareness.delete(clientID);
      gone.push({ clientID, clock: claim.clock, state: null });
    }
  if (gone.length > 0) broadcast(room, conn, { type: "awareness", update: writeAwareness(gone) });
}

// ---------- Connecteur MCP (Claude, Codex…) ----------
// Protocole « Streamable HTTP » sans état : chaque requête JSON-RPC reçoit une réponse JSON.
const uuid = () =>
  randomBytes(16)
    .toString("hex")
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");

/** Messages par requête groupée, et éléments créés par appel d'outil. */
const MCP_BATCH = 10;
const MCP_MAX_CARDS = 200;
const MCP_MAX_QUESTIONS = 100;

/**
 * Écrit des lignes dans les données du compte, en une seule transaction et avec un seul contrôle
 * de l'espace (taille totale ajoutée) ; les appareils les recevront à leur prochaine synchronisation.
 */
function putRecords(user, rows) {
  const items = rows.map(({ tbl, id, data }) => ({ tbl, id, json: JSON.stringify(data) }));
  transaction(user.id, (next) => {
    let added = 0;
    for (const { tbl, id, json } of items) added += byteLength(json) - byteLength(q.record.get(user.id, tbl, id)?.data);
    if (usageOf(user.id) + added > MAX_USER_BYTES) throw new HttpError(413, "Espace de stockage du compte dépassé");
    const now = Date.now();
    for (const { tbl, id, json } of items) q.put.run(user.id, tbl, id, json, now, next());
    addUsage(user.id, added);
  });
}
const putRecord = (user, tbl, id, data) => putRecords(user, [{ tbl, id, data }]);

const str = (schema = {}) => ({ type: "string", ...schema });
const text = (value, max) => String(value ?? "").slice(0, max);

function findPage(user, id) {
  const row = typeof id === "string" ? q.page.get(user.id, id) : undefined;
  const page = row ? JSON.parse(row.data) : null;
  if (!page || page.deleted_at) throw new HttpError(404, `Aucune page avec l'identifiant ${String(id).slice(0, 100)}`);
  return page;
}

/** Formats de page de l'application (colonne `layout`) ; absent : page libre, sans feuilles. */
const PAGE_FORMATS = {
  a4: "Feuille A4 portrait (210 × 297 mm), affichée et imprimée page par page",
  "a4-landscape": "Feuille A4 paysage (297 × 210 mm), affichée et imprimée page par page",
};
const pageFormat = (page) => (Object.hasOwn(PAGE_FORMATS, page?.layout) ? page.layout : null);

/** Repère d'un saut de page dans le texte échangé avec les IA (lu aussi par l'application, voir create_page). */
const PAGE_BREAK = "<!-- saut de page -->";

/** Document Yjs d'une page (base64), ou null s'il est absent ou illisible. */
function pageDoc(page) {
  if (typeof page?.ydoc !== "string" || !page.ydoc) return null;
  try {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, b64(page.ydoc));
    return doc;
  } catch {
    return null;
  }
}

/** Réglages des feuilles gardés dans le document (marges en mm, page de garde, premier numéro). */
function sheetSettingsOf(doc) {
  const raw = doc ? doc.getMap("sheet").toJSON() : {};
  const m = raw.margins && typeof raw.margins === "object" ? raw.margins : null;
  const first = Number(raw.firstNumber);
  return {
    margins_mm: m ? { top: m.top, right: m.right, bottom: m.bottom, left: m.left } : "réglages d'impression",
    cover_page: raw.cover === true,
    first_page_number: Number.isInteger(first) ? first : 1,
    title_on_first_sheet: raw.showTitle === true,
  };
}

/**
 * Texte d'une page en Markdown simple (titres, listes, tableaux, sauts de page, sections), lu dans
 * son document : la structure et le découpage en feuilles restent visibles, contrairement au texte
 * brut de l'index de recherche.
 */
function docChunks(doc, imageRef = defaultImageRef) {
  let out = [];
  let blockId = null;
  // Mise en forme courante en Markdown : une version réécrite par une IA la garde.
  const inline = (d) => {
    if (typeof d.insert !== "string") return "";
    const a = d.attributes ?? {};
    let t = d.insert;
    if (!t.trim()) return t;
    if (a.code) t = `\`${t}\``;
    if (a.bold) t = `**${t}**`;
    if (a.italic) t = `*${t}*`;
    if (a.strike) t = `~~${t}~~`;
    if (typeof a.link?.href === "string") t = `[${t}](${a.link.href})`;
    return t;
  };
  const textOf = (node) => {
    if (node instanceof Y.XmlText) return node.toDelta().map(inline).join("");
    if (!(node instanceof Y.XmlElement) && !(node instanceof Y.XmlFragment)) return "";
    return node.toArray().map(textOf).join("");
  };
  const plain = (node) =>
    node instanceof Y.XmlText
      ? node
          .toDelta()
          .map((d) => (typeof d.insert === "string" ? d.insert : ""))
          .join("")
      : node.toArray
        ? node.toArray().map(plain).join("")
        : "";
  const attr = (node, name) => node.getAttribute(name);
  const yes = (v) => v === true || v === "true";
  // Largeur d'un tableau (<!-- tableau: … -->) : en % du texte, et ses colonnes en parts de cette largeur.
  const tableOptions = (node) => {
    const width = Number(attr(node, "tableWidth"));
    if (!Number.isFinite(width) || width <= 0) return "";
    const first = node.toArray()[0];
    const widths = (first?.toArray?.() ?? []).map((cell) => {
      const w = cell instanceof Y.XmlElement ? cell.getAttribute("colwidth") : null;
      return Number(Array.isArray(w) ? w[0] : w);
    });
    const total = widths.reduce((a, w) => a + w, 0);
    const sized = widths.length && widths.every((w) => Number.isFinite(w) && w > 0);
    // Parts écrites (<!-- tableau: colonnes 42% 13% 45% -->) rendues telles quelles tant que les
    // colonnes gardent les largeurs qu'elles ont données ; sinon les parts actuelles, en % entiers.
    const written = String(attr(node, "tableColumns") ?? "").trim();
    const writtenPx = String(attr(node, "tableColumnsPx") ?? "").trim();
    const shares = !sized
      ? ""
      : written && writtenPx === widths.map((w) => Math.round(w)).join(" ")
        ? `, colonnes ${written}`
        : `, colonnes ${widths.map((w) => `${Math.round((w / total) * 100)}%`).join(" ")}`;
    return `largeur ${Math.round(width)}%${shares}`;
  };
  const ALIGN_WORDS = { center: "centre", right: "droite", justify: "justifié" };
  // Alignement d'un bloc de texte (extension <!-- align: … -->), sauf l'alignement à gauche habituel.
  const aligned = (node, line) => {
    const a = ALIGN_WORDS[attr(node, "textAlignment")];
    return a && line ? `<!-- align: ${a} -->\n${line}` : line;
  };
  const block = (node, depth) => {
    const name = String(node.nodeName).toLowerCase();
    const line = blockLine(node, depth, name);
    return depth === 0 && ["paragraph", "heading", "quote"].includes(name) ? aligned(node, line) : line;
  };
  const blockLine = (node, depth, name) => {
    const indent = "  ".repeat(depth);
    const text = textOf(node).trim();
    switch (name) {
      case "heading": {
        const line = `${"#".repeat(Math.min(6, Math.max(1, Number(attr(node, "level")) || 1)))} ${text}`;
        return yes(attr(node, "tocExclude")) ? `<!-- hors sommaire -->\n${line}` : line;
      }
      case "bulletlistitem":
      case "togglelistitem":
        return `${indent}- ${text}`;
      case "numberedlistitem":
        return `${indent}1. ${text}`;
      case "checklistitem":
        return `${indent}- [${String(attr(node, "checked")) === "true" ? "x" : " "}] ${text}`;
      case "quote":
        return `> ${text}`;
      case "codeblock":
        return `\`\`\`${attr(node, "language") ?? ""}\n${plain(node)}\n\`\`\``;
      case "pagebreak":
        return PAGE_BREAK;
      case "sectionbreak": {
        const columns = Number(attr(node, "columns")) > 1 ? `, ${Number(attr(node, "columns"))} colonnes` : "";
        return `<!-- nouvelle section : ${attr(node, "orientation") === "landscape" ? "paysage" : "portrait"}${columns} -->`;
      }
      case "table": {
        const options = tableOptions(node);
        const rows = node.toArray().map(
          (row) =>
            `| ${row
              .toArray()
              .map((cell) => textOf(cell).trim().replace(/\|/g, "\\|"))
              .join(" | ")} |`,
        );
        if (rows.length === 0) return "";
        const cols = node.toArray()[0].toArray().length;
        const table = [rows[0], `|${" --- |".repeat(cols)}`, ...rows.slice(1)].join("\n");
        return options ? `<!-- tableau: ${options} -->\n${table}` : table;
      }
      case "image": {
        // Les fichiers de l'utilisateur gardent leur adresse nautila-file: (une réécriture les garde).
        const url = String(attr(node, "url") ?? "");
        const width = Number(attr(node, "previewWidth"));
        const a = ALIGN_WORDS[attr(node, "textAlignment")];
        const fit = Number(attr(node, "fit"));
        // Largeur donnée en % : gardée en % tant que l'image n'a pas été redimensionnée (même largeur
        // en pixels qu'alors), comme imageWidthPercent dans src/editor/mdExtensions.ts.
        const percent = Number(attr(node, "relWidth"));
        const inPercent =
          percent > 0 && Math.round(width) === Math.round(Number(attr(node, "relWidthPx"))) ? percent : 0;
        const opts = [
          inPercent
            ? `largeur ${Math.round(inPercent * 100) / 100}%`
            : Number.isFinite(width) && width > 0
              ? `largeur ${Math.round(width)}px`
              : "",
          a ?? "",
          Number.isFinite(fit) && fit > 0 ? `ajuster ${Math.round(fit)}%` : "",
          yes(attr(node, "defer")) ? "flottante" : "",
        ].filter(Boolean);
        // Légende seule (le nom du fichier n'en est pas une : relu, il en deviendrait une).
        const image = `![${String(attr(node, "caption") ?? "").replace(/[[\]\n]/g, "")}](${imageRef(url, blockId)})`;
        return opts.length ? `<!-- image: ${opts.join(", ")} -->\n${image}` : image;
      }
      case "coverpage": {
        const keys = [
          ["title", "titre"],
          ["subtitle", "sous-titre"],
          ["authors", "auteurs"],
          ["institution", "établissement"],
          ["date", "date"],
          ["note", "mention"],
          ["logo", "logo"],
        ];
        // Plusieurs auteurs : une ligne « auteur: » chacun ; les autres champs sur une ligne.
        const lines = keys.flatMap(([k, label]) => {
          const values = String(attr(node, k) ?? "")
            .replace(/-->/g, "")
            .split(/\s*\n\s*/)
            .map((v) => v.trim())
            .filter(Boolean);
          if (!values.length) return [];
          if (k === "authors" && values.length > 1) return values.map((v) => `auteur: ${v}`);
          return [`${label}: ${values.join(" / ")}`];
        });
        return `<!-- page de garde\n${lines.join("\n")}\n-->`;
      }
      case "spacer": {
        const h = Number(attr(node, "height"));
        return `<!-- espace: ${Number.isFinite(h) && h > 0 ? h : 10}mm -->`;
      }
      case "mathblock":
        return `$$${attr(node, "latex") ?? ""}$$`;
      case "flashcard":
        return `Q : ${attr(node, "front") ?? ""}\nR : ${attr(node, "back") ?? ""}`;
      case "divider":
        return "---";
      case "toc": {
        const min = Number(attr(node, "minLevel")) || 1;
        const max = Number(attr(node, "maxLevel")) || 0;
        const title = String(attr(node, "title") ?? "")
          .replace(/-->/g, "")
          .replace(/"/g, "”")
          .replace(/\s+/g, " ")
          .trim();
        const opts = [
          max || min > 1 ? `niveaux ${Math.min(6, Math.max(1, min))}-${Math.min(6, Math.max(min, max || 6))}` : "",
          title ? `titre "${title}"` : "",
        ].filter(Boolean);
        return opts.length ? `<!-- sommaire: ${opts.join(", ")} -->` : "<!-- sommaire -->";
      }
      case "figures":
        return "<!-- table des figures -->";
      case "comment":
        // Commentaire que l'application n'a pas reconnu : rendu tel quel (voir mdExtensions.ts).
        return `<!--${String(attr(node, "text") ?? "").replace(/-->/g, "-- >")}-->`;
      default:
        return text ? `${indent}${text}` : "";
    }
  };
  const walk = (node, depth) => {
    for (const child of node.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue;
      const name = String(child.nodeName).toLowerCase();
      if (name === "blockcontainer") {
        const [content, ...rest] = child.toArray();
        const outer = blockId;
        blockId = child.getAttribute("id") ?? null;
        if (content instanceof Y.XmlElement) {
          const line = block(content, depth);
          if (line) out.push(line);
        }
        for (const r of rest) if (r instanceof Y.XmlElement) walk(r, depth + 1);
        blockId = outer;
      } else walk(child, depth);
    }
  };
  // Un morceau par bloc de premier niveau (avec ses sous-blocs) : l'unité des modifications (pagePatch.mjs).
  const chunks = [];
  const top = (node) => {
    for (const child of node.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue;
      if (String(child.nodeName).toLowerCase() !== "blockcontainer") {
        top(child);
        continue;
      }
      out = [];
      walk({ toArray: () => [child] }, 0);
      if (!out.length) continue;
      const chunk = { id: child.getAttribute("id") ?? null, text: out.join("\n\n") };
      // Commentaire écrit collé à la ligne suivante : rendu de même, sans ligne vide.
      const content = child.toArray()[0];
      if (content instanceof Y.XmlElement && String(content.nodeName).toLowerCase() === "comment") {
        const glue = content.getAttribute("glue");
        if (glue === true || glue === "true") chunk.glue = true;
      }
      chunks.push(chunk);
    }
  };
  top(doc.getXmlFragment("doc"));
  return chunks;
}

/** Texte Markdown d'un document (voir docChunks). */
const docMarkdown = (doc, imageRef) => joinChunks(docChunks(doc, imageRef));

/**
 * Adresse d'une image dans le Markdown, sans compte pour enregistrer les images intégrées : les
 * fichiers joints gardent leur adresse nautila-file:, les images du web leur URL ; les autres sont
 * désignées par leur bloc (nautila-block:).
 */
function defaultImageRef(url, blockId) {
  if (/^(https?:|nautila-file:)/.test(url)) return url;
  return blockId ? `nautila-block:${blockId}` : "image";
}

/**
 * Modifications d'une page existante (outil update_page). Le serveur ne sait pas écrire dans le
 * document d'une page (son format est celui de l'éditeur) : elles attendent dans `import_md`, derrière
 * ce repère, et l'application les applique comme une vraie édition (voir src/data/pendingEdits.ts).
 * Chacune a un identifiant, noté dans la carte EDITS_MAP du document une fois appliquée.
 */
const EDITS_MARK = "<!--nautila-edits-->";
const EDITS_MAP = "nautila-edits";
const MAX_PENDING_EDITS = 50;

function storedEdits(importMd) {
  if (typeof importMd !== "string" || !importMd.startsWith(EDITS_MARK)) return null;
  try {
    const raw = JSON.parse(importMd.slice(EDITS_MARK.length));
    const edits = Array.isArray(raw?.edits) ? raw.edits.filter((e) => typeof e?.id === "string" && e.id) : [];
    return { base: typeof raw?.base === "string" ? raw.base : null, edits };
  } catch {
    return { base: null, edits: [] };
  }
}

/** Modifications pas encore appliquées au document `ydoc` (base64). */
function unapplied(edits, ydoc) {
  if (!edits.length || !ydoc) return edits;
  try {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, b64(ydoc));
    const done = doc.getMap(EDITS_MAP);
    return edits.filter((e) => !done.has(e.id));
  } catch {
    return edits;
  }
}

const editsMark = (base, edits) => EDITS_MARK + JSON.stringify({ base, edits });

/**
 * Ligne de page reçue d'un appareil : les modifications demandées par une IA qu'il n'a pas encore vues
 * (ni appliquées) restent en attente, au lieu d'être effacées par son `import_md` vide.
 */
function keepPendingEdits(current, data) {
  const kept = storedEdits(current?.import_md);
  if (!kept?.edits.length || data.import_md === current.import_md) return data;
  const incoming = storedEdits(data.import_md);
  const known = new Set((incoming?.edits ?? []).map((e) => e.id));
  const missing = unapplied(
    kept.edits.filter((e) => !known.has(e.id)),
    data.ydoc,
  );
  if (!missing.length) return data;
  const base = incoming ? incoming.base : data.ydoc ? null : (data.import_md ?? null);
  return { ...data, import_md: editsMark(base, [...(incoming?.edits ?? []), ...missing]) };
}

/**
 * Appareils (sessions) à qui des modifications en attente ont été confiées : clé « compte|page|modification ».
 * Deux appareils qui appliqueraient la même modification créeraient chacun leurs blocs, et la fusion des
 * documents les garderait tous ; elle n'est donc confiée qu'à un appareil à la fois, pour CLAIM_TTL.
 */
const editClaims = new Map();
const CLAIM_TTL = 10 * 60_000;

/** Demande d'un appareil (POST /api/edits/claim) : les modifications qu'il peut appliquer maintenant. */
function claimEdits(auth, body) {
  const ids = body?.ids;
  if (typeof body?.page !== "string" || !Array.isArray(ids) || ids.length > MAX_PENDING_EDITS)
    throw new HttpError(400, "page et ids attendus");
  if (!ids.every((id) => typeof id === "string" && id.length <= 100)) throw new HttpError(400, "ids invalides");
  const page = findPage(auth.user, body.page);
  // Seulement celles que le document du serveur ne note pas encore comme faites.
  const pending = new Set(unapplied(storedEdits(page.import_md)?.edits ?? [], page.ydoc).map((e) => e.id));
  const now = Date.now();
  if (editClaims.size > 10_000)
    for (const [key, claim] of editClaims) if (now - claim.at >= CLAIM_TTL) editClaims.delete(key);
  const granted = [];
  for (const id of new Set(ids)) {
    if (!pending.has(id)) continue;
    const key = `${auth.user.id}|${page.id}|${id}`;
    const claim = editClaims.get(key);
    if (claim && claim.device !== auth.hash && now - claim.at < CLAIM_TTL) continue;
    editClaims.set(key, { device: auth.hash, at: now });
    granted.push(id);
  }
  return { granted };
}

/** Modification du contenu (remplacement, ajout, ou opérations sur les blocs) encore en attente. */
const contentEdit = (e) => !!e.mode || Array.isArray(e.patch);

/** Texte d'une page pour les IA : Markdown lu dans son document, ou ce qu'il deviendra (modifications en attente). */
function pageText(page, imageRef) {
  const stored = storedEdits(page.import_md);
  if (stored && unapplied(stored.edits, page.ydoc).some(contentEdit)) return page.body ?? "";
  const doc = pageDoc(page);
  try {
    const markdown = doc && docMarkdown(doc, imageRef);
    if (markdown) return markdown;
  } catch {
    /* document illisible : texte brut de l'index */
  }
  return page.body ?? (stored ? stored.base : page.import_md) ?? "";
}

/** Identifiant de fichier stable pour une image intégrée (data:) : le même à chaque lecture. */
const dataFileId = (url) =>
  sha(url)
    .slice(0, 32)
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");

/** Image intégrée (data:) : type et contenu en base64, ou null si elle est illisible. */
function dataImage(url) {
  const m = /^data:([\w.+-]+\/[\w.+-]+)?((?:;[^,;]*)*?)(;base64)?,(.*)$/s.exec(url);
  if (!m) return null;
  const mime = m[1] || "application/octet-stream";
  let data;
  try {
    data = m[3] ? m[4].replace(/\s+/g, "") : Buffer.from(decodeURIComponent(m[4]), "utf8").toString("base64");
  } catch {
    return null;
  }
  return data ? { mime, data } : null;
}

const FILE_REF = /nautila-file:([\w-]{1,100})/g;
const BLOCK_REF = /nautila-block:([\w-]{1,100})/g;

/**
 * Lecture d'une page pour les outils qui la modifient : texte, morceaux par bloc, version, et
 * références d'images. Chaque image a une adresse stable dans le texte : nautila-file:<id> pour un
 * fichier joint, l'URL d'une image du web, nautila-block:<id> pour une image qu'on ne sait désigner
 * autrement. Une image intégrée au document (data:) devient un fichier joint du compte, au même
 * identifiant à chaque lecture (enregistré par save()).
 */
function readForAgent(user, page) {
  const doc = pageDoc(page);
  const files = new Map(); // id → enregistrement à créer
  const images = new Map(); // id de bloc → adresse
  const cited = new Set(); // fichiers déjà dans le document
  const imageRef = (url, blockId) => {
    if (blockId) images.set(blockId, url);
    if (/^https?:/.test(url)) return url;
    const file = /^nautila-file:([\w-]{1,100})$/.exec(url);
    if (file) {
      cited.add(file[1]);
      return url;
    }
    if (url.startsWith("data:")) {
      const image = dataImage(url);
      if (image) {
        const id = dataFileId(url);
        cited.add(id);
        if (!files.has(id) && !q.hasFile.get(user.id, id)) {
          const ext = (image.mime.split("/")[1] ?? "bin").replace(/[^\w]/g, "").slice(0, 8) || "bin";
          files.set(id, { id, name: `image.${ext}`, mime: image.mime, data: image.data, created_at: Date.now() });
        }
        return `nautila-file:${id}`;
      }
    }
    return blockId ? `nautila-block:${blockId}` : "image";
  };
  const text = pageText(page, imageRef);
  let chunks = null;
  if (doc) {
    try {
      chunks = docChunks(doc, imageRef);
    } catch {
      chunks = null;
    }
  }
  return {
    doc,
    text,
    chunks,
    images,
    cited,
    version: pageVersion(page, text),
    /** Lignes à enregistrer avec la page : images intégrées devenues fichiers, et leur lien à la page. */
    fileRows: () =>
      [...files.values()].flatMap((f) => [
        { tbl: "files", id: f.id, data: f },
        { tbl: "page_files", id: `${page.id}|${f.id}`, data: { page_id: page.id, file_id: f.id } },
      ]),
    /** Enregistre les fichiers des images intégrées (une seule fois : l'identifiant ne change pas). */
    save() {
      const rows = this.fileRows();
      if (rows.length) putRecords(user, rows);
      files.clear();
    },
  };
}

/**
 * Fichiers utilisés par une page, dans l'ordre du document : images et autres blocs à fichier
 * (`file` : identifiant d'un fichier joint, `data` : image intégrée), et couverture de la page.
 */
function pageFileUses(page) {
  const out = [];
  const add = (url, type, caption) => {
    if (typeof url !== "string") return;
    const file = /^nautila-file:([\w-]{1,100})$/.exec(url);
    if (file) out.push({ file: file[1], type, caption });
    else if (url.startsWith("data:")) out.push({ data: url, type, caption });
  };
  const doc = pageDoc(page);
  const walk = (node) => {
    for (const child of node.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue;
      const url = child.getAttribute("url");
      if (url) add(url, String(child.nodeName), String(child.getAttribute("caption") ?? "").trim());
      walk(child);
    }
  };
  if (doc) walk(doc.getXmlFragment("doc"));
  add(page.cover, "cover", "");
  return out;
}

/** Version d'une page telle qu'une IA la voit (titre, format, texte) : change dès que l'un d'eux change. */
const pageVersion = (page, text) =>
  `v${sha(JSON.stringify([page.title ?? "", page.layout ?? null, text])).slice(0, 16)}`;

/** Refuse une modification faite sur une version dépassée de la page. */
function checkVersion(base, current) {
  if (base === undefined || base === null) return;
  if (typeof base !== "string") throw new HttpError(400, "base_version doit être un texte (version donnée par read_page)");
  if (base !== current)
    throw new HttpError(
      409,
      `Conflit : la page a changé depuis la version ${base}. Version actuelle : ${current}. Relis-la avec read_page, refais tes modifications sur ce texte et renvoie-les avec base_version "${current}".`,
    );
}

/** Vérifie que chaque image du nouveau texte désigne une image connue ; lève une erreur sinon. */
function checkImageRefs(user, page, read, markdown) {
  const unknown = [];
  for (const [, id] of markdown.matchAll(FILE_REF)) {
    if (read.cited.has(id) || q.hasFile.get(user.id, id)) continue;
    if (page.share_id && q.sharedFile.get(page.share_id, id, user.id)) continue;
    unknown.push(`nautila-file:${id}`);
  }
  for (const [, id] of markdown.matchAll(BLOCK_REF)) if (!read.images.has(id)) unknown.push(`nautila-block:${id}`);
  if (unknown.length)
    throw new HttpError(
      400,
      `Image inconnue : ${[...new Set(unknown)].slice(0, 10).join(", ")}. Garde les références d'images telles que read_page les donne (ou un fichier de list_files) ; la page n'a pas été modifiée.`,
    );
}

/** Page que ce compte peut modifier par les outils (ni base de données, ni verrouillée, ni en lecture seule). */
function writablePage(user, id) {
  const page = findPage(user, id);
  if (page.kind === "database") throw new HttpError(400, "Une base de données ne se modifie pas avec cet outil");
  if (page.locked) throw new HttpError(403, "Page verrouillée dans l'application : déverrouille-la pour la modifier");
  const share = page.share_id ? q.share.get(page.share_id) : null;
  if (share && ["view", "none"].includes(roleOf(share, user)))
    throw new HttpError(403, "Page partagée en lecture seule pour ce compte");
  return page;
}

/**
 * Enregistre une modification de page (update_page, edit_page). Le nouveau texte est comparé aux
 * blocs du document (pagePatch.mjs) : seuls ceux qui changent sont remplacés, par l'application, à
 * l'ouverture de la page. `read` : lecture déjà faite (readForAgent), sinon faite ici.
 */
function writePage(user, page, { markdown, mode = "replace", title, format, look, baseVersion, read }) {
  read ??= readForAgent(user, page);
  checkVersion(baseVersion, read.version);
  let newText;
  if (markdown !== undefined)
    newText = mode === "append" ? (read.text ? `${read.text}\n\n${markdown}` : markdown) : markdown;
  if (newText !== undefined) checkImageRefs(user, page, read, newText);

  const next = { ...page, updated_at: Date.now() };
  if (title !== undefined) next.title = text(title, 300);
  if (format !== undefined) next.layout = format;
  const stored = storedEdits(page.import_md);
  const edit = { id: uuid(), ...(look ?? {}) };
  const wanted = (e) => contentEdit(e) || "layout" in e || "theme" in e || "style" in e;
  let changed = false;
  let plan = null;
  if (!page.ydoc) {
    // Page jamais ouverte : son contenu en attente est réécrit (le format suit la ligne de la page,
    // sauf pour une page partagée, dont le document fait foi).
    let base = stored ? stored.base : (page.import_md ?? null);
    let edits = stored ? stored.edits : [];
    if (newText !== undefined && newText !== read.text) {
      changed = true;
      next.body = newText;
      if (mode === "replace" || (!edits.length && !/^<!--(html|blocks)-->/.test(base ?? ""))) {
        base = mode === "append" && base ? `${base}\n\n${markdown}` : newText;
        if (mode === "replace") edits = edits.filter((e) => !contentEdit(e));
      } else Object.assign(edit, { mode, markdown });
    }
    if (format !== undefined && page.share_id) edit.layout = format;
    if (wanted(edit)) edits = [...edits, edit];
    next.import_md = edits.length ? editsMark(base, edits) : base;
  } else {
    let edits = stored ? unapplied(stored.edits, page.ydoc) : [];
    if (newText !== undefined) {
      const pendingContent = edits.some(contentEdit);
      // Remplacement ou ajout en attente d'un ancien serveur : on ne sait pas encore à quels blocs il aboutira.
      const legacy = edits.some((e) => e.mode);
      if (!legacy && read.chunks && read.chunks.every((c) => c.id)) {
        plan = planPatch(read.chunks, newText);
        // Les opérations sont calculées sur le document : elles remplacent celles encore en attente.
        edits = edits.filter((e) => !contentEdit(e));
        if (plan.length) edit.patch = plan;
        changed = plan.length > 0 || pendingContent;
      } else if (newText !== read.text) {
        if (mode === "replace") edits = edits.filter((e) => !contentEdit(e));
        Object.assign(edit, mode === "replace" ? { mode, markdown: newText } : { mode, markdown });
        changed = true;
      }
      if (changed) next.body = newText;
    }
    if (format !== undefined) edit.layout = format;
    // Version du document sur laquelle la modification est calculée : un appareil qui ne l'a pas encore
    // reçue attend de l'avoir avant de l'appliquer (voir src/data/pendingEdits.ts, covers).
    if (contentEdit(edit) && read.doc) edit.sv = Buffer.from(Y.encodeStateVector(read.doc)).toString("base64");
    if (wanted(edit)) edits = [...edits, edit];
    next.import_md = edits.length ? editsMark(null, edits) : null;
  }

  if (!changed && title === undefined && format === undefined && !look)
    return {
      id: page.id,
      title: page.title,
      layout: pageFormat(page),
      version: read.version,
      applied: "rien à changer : le texte est celui de la page",
    };
  if (storedEdits(next.import_md)?.edits.length > MAX_PENDING_EDITS)
    throw new HttpError(409, "Trop de modifications en attente : ouvre la page dans l'application pour les appliquer");
  putRecords(user, [...read.fileRows(), { tbl: "pages", id: page.id, data: next }]);
  const after = readForAgent(user, next);
  return {
    id: page.id,
    title: next.title,
    layout: pageFormat(next),
    version: after.version,
    applied: storedEdits(next.import_md)
      ? "à l'ouverture de la page dans l'application (tout de suite si elle est ouverte) ; render_page la montre déjà"
      : "immédiatement",
    // Bilan bloc par bloc (sous-blocs compris) : pas seulement les blocs de premier niveau retirés.
    ...(newText !== undefined && changed ? { blocks: blockChanges(read.text, newText) } : {}),
  };
}

/** Paramètre `theme` des outils de page. */
const THEME_PARAM = {
  type: "string",
  enum: Object.keys(DOC_THEMES),
  description: `Thème du document : ${Object.entries(DOC_THEMES)
    .map(([k, t]) => `"${k}" (${t.label})`)
    .join(", ")} ; "nautila" est le rendu habituel`,
};

/** Thème et style demandés à un outil (vérifiés), ou null s'il n'y en a pas. */
function styleEdit(theme, rawStyle) {
  if (theme === undefined && rawStyle === undefined) return null;
  // Certains clients MCP envoient l'objet en texte JSON (« style : un objet est attendu ») : il est relu.
  const style = coerceStyle(rawStyle);
  if (theme !== undefined && theme !== null && !Object.hasOwn(DOC_THEMES, theme))
    throw new HttpError(
      400,
      `theme doit valoir ${Object.keys(DOC_THEMES)
        .map((k) => `"${k}"`)
        .join(", ")}`,
    );
  if (style !== undefined && style !== null) {
    const problems = styleProblems(style);
    if (problems.length) throw new HttpError(400, `Style refusé :\n- ${problems.slice(0, 20).join("\n- ")}`);
    if (JSON.stringify(style).length > 20_000) throw new HttpError(413, "style trop volumineux");
  }
  return { ...(theme !== undefined ? { theme } : {}), ...(style !== undefined ? { style } : {}) };
}

/** Règles des modifications de page, reprises dans les descriptions des outils. */
const IMAGE_REFS_HELP =
  "Images : chaque image du texte a une référence stable, à recopier telle quelle : ![Légende](nautila-file:<id>) pour un fichier joint (list_files les décrit), l'URL d'une image du web, ou ![Légende](nautila-block:<id>) pour une image que seul son bloc désigne ; la ligne <!-- image: largeur …, centre --> qui la précède donne sa largeur et son alignement. Le texte entre crochets est la légende. Une référence inconnue fait refuser la modification, sans rien changer.";
const VERSION_HELP =
  "Versions : read_page renvoie `version` ; passe-la en `base_version`. Si la page a changé depuis (dans l'application ou par un autre appel), la modification est refusée avec la version actuelle : relis la page et recommence sur ce texte. Chaque modification réussie renvoie la nouvelle `version`, à utiliser pour la suivante.";
const KEEP_HELP =
  "Rien n'est perdu : le texte envoyé est comparé à la page bloc par bloc, et seuls les blocs dont le texte change sont remplacés. Les autres restent identiques, avec ce que le Markdown ne montre pas (dessins, flashcards, mise en forme avancée, largeurs). Chaque appel crée une version dans l'historique de la page.";
const EDIT_PAGE_DESCRIPTION = `Modifie quelques passages d'une page sans la renvoyer entière : chaque remplacement { old_text, new_text } porte sur le Markdown tel que read_page le renvoie. old_text doit y apparaître exactement une fois au moment où il s'applique (les remplacements s'appliquent dans l'ordre) : recopie-le exactement, avec assez de contexte pour qu'il soit unique ; new_text vide le supprime. Tout passe ou rien : si un remplacement échoue (old_text absent ou en plusieurs exemplaires), l'erreur dit lequel et pourquoi, et la page n'est pas modifiée.

${KEEP_HELP}

${VERSION_HELP} base_version est obligatoire ici.

${IMAGE_REFS_HELP} Pour changer une légende, remplace le texte entre crochets ; pour la largeur, la ligne <!-- image: … -->.

Les commentaires de mise en page (<!-- tableau: … -->, <!-- hors sommaire -->, <!-- sommaire: … -->…) font partie du texte : garde-les avec le bloc qu'ils précèdent.

Réponse : \`blocks.replaced\` compte les blocs dont le texte ou le type a changé (un titre devenu paragraphe en gras compte), \`blocks.added\` et \`blocks.removed\` les blocs ajoutés et supprimés, \`blocks.kept\` ceux qui restent tels quels.

La modification est appliquée par l'application à l'ouverture de la page (tout de suite si elle est ouverte) ; render_page et read_page la montrent déjà. Préfère edit_page à update_page pour corriger une page existante.`;

const TOOLS = [
  {
    name: "search_notes",
    description:
      "Cherche un texte dans le titre et le contenu de toutes les notes de l'utilisateur. Renvoie les pages correspondantes avec un extrait.",
    inputSchema: {
      type: "object",
      properties: { query: str({ description: "Mots à chercher" }) },
      required: ["query"],
    },
    run(user, { query }) {
      const words = text(query, 500).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 20);
      const found = [];
      for (const p of q.pageTexts.iterate(user.id)) {
        const content = `${p.title ?? ""}\n${p.body ?? ""}`;
        const lower = content.toLowerCase();
        const score = words.filter((w) => lower.includes(w)).length;
        if (score === 0) continue;
        const at = Math.max(0, lower.indexOf(words.find((w) => lower.includes(w)) ?? "") - 80);
        found.push({ id: p.id, title: p.title, kind: p.kind, score, excerpt: content.slice(at, at + 300) });
      }
      return found.sort((a, b) => b.score - a.score).slice(0, 20);
    },
  },
  {
    name: "list_pages",
    description:
      'Liste toutes les pages (semestres, matières, notes, bases de données) avec leur parent, pour comprendre l\'organisation des cours. `layout` vaut "a4" ou "a4-landscape" pour un document en feuilles A4 (mis en page comme un traitement de texte), null pour une page libre.',
    inputSchema: { type: "object", properties: {} },
    run: (user) =>
      q.pageList.all(user.id).map((p) => ({
        id: p.id,
        title: p.title,
        kind: p.kind,
        layout: pageFormat(p),
        parent_id: p.parent_id,
        updated_at: Number.isFinite(p.updated_at) ? new Date(p.updated_at).toISOString() : null,
      })),
  },
  {
    name: "read_page",
    description: `Renvoie le contenu d'une page en Markdown (titres, listes, tableaux, gras, liens…) et ses flashcards. Pour un document en feuilles A4 (\`layout\`), le texte montre aussi les sauts de page (\`${PAGE_BREAK}\`), les sections et les extensions de mise en page (page de garde, sommaire et ses options, titres hors sommaire, alignements, espaces, largeur et ajustement des images, largeur des tableaux et de leurs colonnes : voir \`markdown_extensions\`), et \`sheet\` donne la mise en page : respecte ce format si tu proposes une version modifiée. \`style\` donne le style du document (thème, polices, couleurs, code, tableaux et leur largeur \`table.width\`, sommaire \`toc.depth\`, nouvelle page avant les titres de niveau 1 \`headings.h1.pageBreakBefore\`, en-tête et pied de page, marges ; schéma complet dans le paramètre \`style\` d'update_page) : \`document\` ce que la page règle elle-même, \`effective\` le résultat avec le thème ; \`themes\` et \`fonts\` listent les valeurs possibles. \`version\` identifie l'état lu : à passer en base_version à edit_page ou update_page.

${IMAGE_REFS_HELP}

Pour corriger quelques passages, utilise edit_page ; pour réécrire la page, update_page avec ce texte modifié ; pour voir le résultat imprimé, render_page.`,
    inputSchema: { type: "object", properties: { page_id: str() }, required: ["page_id"] },
    run(user, { page_id }) {
      const page = findPage(user, page_id);
      const layout = pageFormat(page);
      const read = readForAgent(user, page);
      // Images intégrées au document : enregistrées comme fichiers, pour que leurs références tiennent.
      try {
        read.save();
      } catch {
        /* espace plein : la lecture se fait quand même, ces images seront refusées à l'écriture */
      }
      const { text, doc } = read;
      const sheet = layout ? { format: PAGE_FORMATS[layout], ...sheetSettingsOf(doc) } : undefined;
      const stored = storedEdits(page.import_md);
      let style;
      try {
        style = pageStyle(doc, stored ? unapplied(stored.edits, page.ydoc) : []);
      } catch {
        style = pageStyle(null);
      }
      return {
        id: page.id,
        title: page.title,
        kind: page.kind,
        layout,
        version: read.version,
        ...(sheet ? { sheet } : {}),
        text,
        style,
        themes: themeList(),
        fonts: DOC_FONTS,
        markdown_extensions: MARKDOWN_EXTENSIONS,
        flashcards: q.cardsOf.all(user.id, page_id),
      };
    },
  },
  {
    name: "create_flashcards",
    description:
      "Ajoute des flashcards (question / réponse) au paquet d'une page. Elles apparaissent dans les révisions de l'application.",
    inputSchema: {
      type: "object",
      properties: {
        page_id: str({ description: "Page (cours) à laquelle rattacher les cartes" }),
        cards: {
          type: "array",
          minItems: 1,
          maxItems: MCP_MAX_CARDS,
          items: { type: "object", properties: { front: str(), back: str() }, required: ["front", "back"] },
        },
      },
      required: ["page_id", "cards"],
    },
    run(user, { page_id, cards }) {
      findPage(user, page_id);
      const now = Date.now();
      const due = new Date(now).toISOString();
      const fsrs = JSON.stringify({
        due,
        stability: 0,
        difficulty: 0,
        elapsed_days: 0,
        scheduled_days: 0,
        reps: 0,
        lapses: 0,
        learning_steps: 0,
        state: 0,
      });
      if (Array.isArray(cards) && cards.length > MCP_MAX_CARDS)
        throw new HttpError(400, `Au plus ${MCP_MAX_CARDS} cartes par appel : découpe la liste en plusieurs appels.`);
      const rows = [];
      for (const c of Array.isArray(cards) ? cards : []) {
        const front = text(c?.front, 10_000).trim();
        const back = text(c?.back, 10_000).trim();
        if (!front || !back) continue;
        const id = `extra:${uuid()}`;
        rows.push({ tbl: "cards", id, data: { id, page_id, front, back, fsrs, due: now, created_at: now } });
      }
      putRecords(user, rows);
      return { created: rows.length };
    },
  },
  {
    name: "create_quiz",
    description: "Crée un quiz à choix multiples, jouable dans l'écran Révisions de l'application.",
    inputSchema: {
      type: "object",
      properties: {
        title: str(),
        page_id: str({ description: "Page (cours) concernée, facultatif" }),
        questions: {
          type: "array",
          minItems: 1,
          maxItems: MCP_MAX_QUESTIONS,
          items: {
            type: "object",
            properties: {
              question: str(),
              choices: { type: "array", minItems: 2, items: str() },
              answer: { type: "integer", description: "Indice (à partir de 0) de la bonne réponse dans choices" },
              explanation: str({ description: "Explication affichée après la réponse, facultatif" }),
            },
            required: ["question", "choices", "answer"],
          },
        },
      },
      required: ["title", "questions"],
    },
    run(user, { title, page_id, questions }) {
      if (page_id) findPage(user, page_id);
      if (Array.isArray(questions) && questions.length > MCP_MAX_QUESTIONS)
        throw new HttpError(400, `Au plus ${MCP_MAX_QUESTIONS} questions par quiz.`);
      const clean = (Array.isArray(questions) ? questions : [])
        .map((x) => ({
          question: text(x?.question, 5_000).trim(),
          choices: (Array.isArray(x?.choices) ? x.choices.slice(0, 20) : []).map((c) => text(c, 2_000)),
          answer: Number(x?.answer),
          explanation: x?.explanation ? text(x.explanation, 5_000) : "",
        }))
        .filter(
          (x) =>
            x.question &&
            x.choices.length >= 2 &&
            Number.isInteger(x.answer) &&
            x.answer >= 0 &&
            x.answer < x.choices.length,
        );
      if (clean.length === 0) throw new HttpError(400, "Aucune question valide");
      const id = uuid();
      putRecord(user, "quizzes", id, {
        id,
        page_id: page_id ?? null,
        title: text(title, 200),
        questions: JSON.stringify(clean),
        created_at: Date.now(),
      });
      return { id, questions: clean.length };
    },
  },
  {
    name: "create_page",
    description: `Crée une nouvelle page de notes à partir de Markdown (fiche de révision, résumé, devoir à rendre…). Le contenu est mis en forme à la première ouverture dans l'application. Avec layout "a4" ou "a4-landscape", la page est un document en feuilles A4 (imprimable tel quel) : une ligne \`${PAGE_BREAK}\` y force un saut de page, et les extensions de mise en page s'écrivent en commentaires HTML (${MARKDOWN_EXTENSIONS.map((e) => e.name).join(", ")} ; syntaxe complète dans read_page.markdown_extensions et update_page). \`theme\` et \`style\` règlent la mise en forme du document comme dans update_page. Vérifie le résultat avec render_page.`,
    inputSchema: {
      type: "object",
      properties: {
        title: str(),
        markdown: str(),
        parent_id: str({ description: "Page parente, facultatif" }),
        layout: {
          type: "string",
          enum: ["a4", "a4-landscape"],
          description: "Document en feuilles A4 (portrait ou paysage) ; sans cette valeur, page libre",
        },
        theme: THEME_PARAM,
        style: STYLE_SCHEMA,
      },
      required: ["title", "markdown"],
    },
    run(user, { title, markdown, parent_id, layout, theme, style }) {
      if (parent_id) findPage(user, parent_id);
      if (layout !== undefined && layout !== null && !Object.hasOwn(PAGE_FORMATS, layout))
        throw new HttpError(400, 'layout doit valoir "a4" ou "a4-landscape"');
      const look = styleEdit(theme, style);
      const id = uuid();
      const now = Date.now();
      const body = text(markdown, 2 * MB);
      putRecord(user, "pages", id, {
        id,
        parent_id: parent_id ?? null,
        kind: "note",
        title: text(title, 300),
        icon: null,
        layout: layout ?? null,
        position: now,
        ydoc: null,
        body,
        // Mise en forme demandée : appliquée avec le contenu à la première ouverture.
        import_md: look ? editsMark(body, [{ id: uuid(), ...look }]) : body,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        favorite: 0,
        full_width: 0,
        cover: null,
        locked: 0,
        font: "sans",
        small_text: 0,
        props: null,
        share_id: null,
      });
      return { id, layout: layout ?? null };
    },
  },
  {
    name: "update_page",
    description: `Modifie une page existante : remplace tout son contenu par du Markdown (mode "replace", par défaut) ou ajoute du Markdown à la fin (mode "append"), change son titre, son format (layout "a4", "a4-landscape" ou "free" pour une page libre) ou la mise en forme du document (theme, style). Pour une réécriture, lis d'abord la page avec read_page et renvoie son texte modifié, entier. Pour ne changer que quelques passages, edit_page est plus simple et plus sûr.

${KEEP_HELP} Renvoyer le texte de read_page sans le changer ne modifie rien.

${VERSION_HELP}

${IMAGE_REFS_HELP}

Mise en page dans le Markdown (commentaires HTML, ignorés par les autres outils) :
${MARKDOWN_EXTENSIONS.map((e) => `- ${e.name} : ${e.syntax.replace(/\n/g, " ⏎ ")} → ${e.effect}`).join("\n")}

Style du document (gardé avec la page, pas dans le texte) : \`theme\` choisit un point de départ (${Object.entries(
      DOC_THEMES,
    )
      .map(([k, t]) => `"${k}" : ${t.description}`)
      .join(
        " ; ",
      )}) ; \`style\` le surcharge par une modification partielle (polices, tailles, couleurs, titres h1–h4, code, tableaux, en-tête et pied de page avec {page}, {pages}, {titre}, {date}, marges, premier numéro de page). Mise en page : \`headings.h1.pageBreakBefore\` ("always", "auto" : nouvelle page seulement si la page en cours est remplie à plus de 60 % environ, "never" par défaut), \`toc.depth\` (niveaux du sommaire par défaut, 1 à 6), \`table.width\` ("auto" ou "full" : toute la largeur). Exemple : theme "rapport-sobre" et style {"footer": {"center": "page {page} / {pages}"}, "headings": {"h1": {"pageBreakBefore": "auto"}}, "toc": {"depth": 2}}. Sans style, une page garde exactement son rendu.

Découpage en pages, toujours appliqué : un titre (et un paragraphe court entièrement en gras suivi d'un tableau, d'une liste, de code ou d'un paragraphe) n'est jamais le dernier élément d'une page ; un paragraphe coupé garde deux lignes de chaque côté (un paragraphe de trois lignes passe donc entier à la page suivante) ; un tableau coupé garde deux lignes de données de chaque côté (l'en-tête est répété) et un tableau de 6 lignes de données ou moins ne se coupe pas.

Réponse : \`blocks.replaced\` compte les blocs dont le texte ou le type a changé, \`blocks.added\` et \`blocks.removed\` les blocs ajoutés et supprimés, \`blocks.kept\` ceux qui restent tels quels.

La modification est appliquée par l'application à l'ouverture de la page (tout de suite si elle est ouverte), et la version précédente reste dans son historique. Vérifie le résultat avec render_page.`,
    inputSchema: {
      type: "object",
      properties: {
        page_id: str(),
        markdown: str({ description: "Nouveau contenu (replace) ou contenu à ajouter (append) ; facultatif" }),
        mode: { type: "string", enum: ["replace", "append"], description: 'Par défaut "replace"' },
        base_version: str({
          description: "Version de la page donnée par read_page : refus (conflit) si elle a changé depuis. Facultatif, conseillé",
        }),
        title: str({ description: "Nouveau titre, facultatif" }),
        layout: {
          type: "string",
          enum: ["a4", "a4-landscape", "free"],
          description: "Nouveau format, facultatif : feuilles A4 portrait ou paysage, ou page libre",
        },
        theme: THEME_PARAM,
        style: STYLE_SCHEMA,
      },
      required: ["page_id"],
    },
    run(user, { page_id, markdown, mode = "replace", title, layout, theme, style, base_version }) {
      const page = writablePage(user, page_id);
      if (mode !== "replace" && mode !== "append") throw new HttpError(400, 'mode doit valoir "replace" ou "append"');
      if (markdown !== undefined && typeof markdown !== "string")
        throw new HttpError(400, "markdown doit être un texte");
      if (title !== undefined && typeof title !== "string") throw new HttpError(400, "title doit être un texte");
      let format;
      if (layout === "free" || layout === null) format = null;
      else if (layout !== undefined) {
        if (!Object.hasOwn(PAGE_FORMATS, layout))
          throw new HttpError(400, 'layout doit valoir "a4", "a4-landscape" ou "free"');
        format = layout;
      }
      const look = styleEdit(theme, style);
      if (markdown === undefined && title === undefined && format === undefined && !look)
        throw new HttpError(400, "Rien à modifier : donne markdown, title, layout, theme ou style");

      const md = markdown === undefined ? undefined : text(markdown, 2 * MB);
      return writePage(user, page, { markdown: md, mode, title, format, look, baseVersion: base_version });
    },
  },
  {
    name: "edit_page",
    description: EDIT_PAGE_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        page_id: str(),
        base_version: str({ description: "Version de la page donnée par read_page (ou par la dernière modification)" }),
        edits: {
          type: "array",
          minItems: 1,
          maxItems: 100,
          description: "Remplacements appliqués dans l'ordre, tous ou aucun",
          items: {
            type: "object",
            properties: {
              old_text: str({ description: "Texte exact du Markdown de read_page, présent une seule fois" }),
              new_text: str({ description: "Texte qui le remplace (vide pour le supprimer)" }),
            },
            required: ["old_text", "new_text"],
          },
        },
      },
      required: ["page_id", "base_version", "edits"],
    },
    run(user, { page_id, base_version, edits: rawEdits }) {
      const page = writablePage(user, page_id);
      let edits = rawEdits;
      if (typeof edits === "string") {
        try {
          edits = JSON.parse(edits);
        } catch {
          throw new HttpError(400, "edits doit être une liste de { old_text, new_text } (JSON illisible)");
        }
      }
      if (typeof base_version !== "string" || !base_version)
        throw new HttpError(400, "base_version est obligatoire : c'est la version donnée par read_page");
      if (!Array.isArray(edits) || edits.length === 0 || edits.length > 100)
        throw new HttpError(400, "edits doit être une liste de 1 à 100 remplacements { old_text, new_text }");
      if (!page.ydoc && /^<!--(html|blocks)-->/.test(storedEdits(page.import_md)?.base ?? page.import_md ?? ""))
        throw new HttpError(
          409,
          "Page importée jamais ouverte : ouvre-la une fois dans l'application, ou réécris-la avec update_page",
        );
      const read = readForAgent(user, page);
      checkVersion(base_version, read.version);
      let next;
      try {
        next = applyTextEdits(read.text, edits);
      } catch (err) {
        throw new HttpError(400, `${err.message.replace(/\.$/, "")}. Aucune modification n'a été enregistrée.`);
      }
      if (next.length > 2 * MB) throw new HttpError(413, "Page trop longue après modification");
      return writePage(user, page, { markdown: next, mode: "replace", read });
    },
  },
  {
    name: "render_page",
    description:
      'Rend une page telle qu\'elle s\'imprime (même moteur et même mise en forme que l\'export PDF de l\'application : thème, polices intégrées, page de garde, sommaire numéroté, en-têtes et pieds), modifications en attente comprises. format "pdf" (par défaut) renvoie le PDF ; format "png" renvoie une image par page (pages : "1-3,5", 20 au plus). Sert à vérifier une mise en page après update_page ou edit_page. Les images venues d\'autres sites ne sont pas chargées. Un rendu long (plus de 45 s) continue sur le serveur : l\'outil le dit, et le relancer avec les mêmes paramètres renvoie le résultat dès qu\'il est prêt ; un rendu déjà fait est renvoyé aussitôt tant que la page n\'a pas changé. Une réponse trop lourde (PDF de plus de 12 Mo) est refusée avec sa taille : rends alors en PNG, quelques pages à la fois.',
    inputSchema: {
      type: "object",
      properties: {
        page_id: str(),
        format: { type: "string", enum: ["pdf", "png"], description: 'Par défaut "pdf"' },
        pages: str({ description: 'Pages à rendre en PNG, ex. "1-3,5" (par défaut les 20 premières)' }),
        scale: { type: "number", description: "Échelle des images PNG (0,5 à 3 ; 1,5 par défaut ≈ 108 ppp)" },
      },
      required: ["page_id"],
    },
    async run(user, { page_id, format = "pdf", pages, scale }) {
      const page = findPage(user, page_id);
      if (page.kind === "database") throw new HttpError(400, "Une base de données ne se rend pas avec cet outil");
      if (format !== "pdf" && format !== "png") throw new HttpError(400, 'format doit valoir "pdf" ou "png"');
      const zoom = scale === undefined ? 1.5 : Number(scale);
      if (!Number.isFinite(zoom) || zoom < 0.5 || zoom > 3) throw new HttpError(400, "scale doit être entre 0,5 et 3");
      const result = await renderPageOf(user, page, { format, pages, scale: zoom });
      const name = `${(page.title || "page").replace(/[\\/:*?"<>|]/g, "-").slice(0, 80)}.pdf`;
      const mb = (n) => `${(n / MB).toFixed(1).replace(".", ",")} Mo`;
      const meta = {
        id: page.id,
        title: page.title,
        layout: pageFormat(page),
        pages: result.pages,
        cover_pages: result.cover_pages,
        first_page_number: result.first_page_number,
      };
      if (format === "png") {
        // Images renvoyées tant que la réponse reste d'une taille que les clients acceptent.
        const sent = [];
        let bytes = 0;
        for (const image of result.images) {
          if (sent.length > 0 && bytes + image.png.length > RENDER_REPLY_BYTES) break;
          sent.push(image);
          bytes += image.png.length;
        }
        const omitted = result.images.slice(sent.length).map((i) => i.page);
        const summary = {
          ...meta,
          rendered: sent.map((i) => i.page),
          bytes,
          ...(omitted.length
            ? {
                omitted,
                note: `Pages ${omitted.join(", ")} non renvoyées (réponse limitée à ${mb(RENDER_REPLY_BYTES)}) : demande-les avec pages, ou une échelle plus petite.`,
              }
            : {}),
        };
        return {
          content: [
            { type: "text", text: JSON.stringify(summary) },
            ...sent.map((i) => ({ type: "image", data: i.png, mimeType: "image/png" })),
          ],
        };
      }
      if (result.pdf.length > RENDER_REPLY_BYTES)
        throw new HttpError(
          413,
          `Le PDF fait ${mb(result.pdf.length)} (${result.pages} pages), trop pour une réponse (limite ${mb(RENDER_REPLY_BYTES)}) : vérifie la mise en page en PNG, quelques pages à la fois (format "png", pages "1-5"), ou réduis les images de la page.`,
        );
      const summary = { type: "text", text: JSON.stringify({ ...meta, file: name, bytes: result.pdf.length }) };
      return {
        content: [
          summary,
          {
            type: "resource",
            resource: {
              uri: `nautila://render/${page.id}.pdf`,
              mimeType: "application/pdf",
              blob: result.pdf.toString("base64"),
            },
          },
        ],
      };
    },
  },
  {
    name: "list_tasks",
    description: "Liste les devoirs et examens avec leur échéance.",
    inputSchema: { type: "object", properties: {} },
    run: (user) =>
      q.tasks.all(user.id).map(({ data }) => {
        const t = JSON.parse(data);
        return {
          title: t.title,
          kind: t.kind,
          done: !!t.done,
          due: Number.isFinite(t.due_at) ? new Date(t.due_at).toISOString().slice(0, 10) : null,
          course_id: t.course_id,
        };
      }),
  },
  {
    name: "list_files",
    description:
      "Liste les fichiers joints aux notes (images, PDF, audio) : pour chacun, sa référence (nautila-file:<id>, celle du texte de read_page), son nom, son type, sa taille, sa date d'ajout, et les pages qui l'utilisent (page_id, titre, légende de la figure). Avec page_id, seulement les fichiers de cette page, dans l'ordre où ils y apparaissent. Les images intégrées au document d'une page y deviennent des fichiers joints, avec une référence stable.",
    inputSchema: {
      type: "object",
      properties: { page_id: str({ description: "Ne lister que les fichiers utilisés par cette page, facultatif" }) },
    },
    run(user, { page_id } = {}) {
      const pages = page_id ? [findPage(user, page_id)] : q.livePages.all(user.id).map((r) => JSON.parse(r.data));
      const uses = new Map(); // id du fichier → utilisations
      const order = [];
      const created = [];
      for (const page of pages) {
        for (const use of pageFileUses(page)) {
          let id = use.file;
          if (!id && use.data) {
            id = dataFileId(use.data);
            const image = dataImage(use.data);
            if (image && !q.hasFile.get(user.id, id) && !created.some((r) => r.id === id)) {
              const ext = (image.mime.split("/")[1] ?? "bin").replace(/[^\w]/g, "").slice(0, 8) || "bin";
              created.push(
                { tbl: "files", id, data: { id, name: `image.${ext}`, mime: image.mime, data: image.data, created_at: Date.now() } },
                { tbl: "page_files", id: `${page.id}|${id}`, data: { page_id: page.id, file_id: id } },
              );
            }
          }
          if (!id) continue;
          if (!uses.has(id)) {
            uses.set(id, []);
            order.push(id);
          }
          uses.get(id).push({
            page_id: page.id,
            title: page.title ?? "",
            type: use.type,
            ...(use.caption ? { caption: use.caption } : {}),
          });
        }
      }
      if (created.length) {
        try {
          putRecords(user, created.filter((r, i) => created.findIndex((o) => o.tbl === r.tbl && o.id === r.id) === i));
        } catch {
          /* espace plein : ces images restent intégrées, sans fichier */
        }
      }
      const files = new Map(q.fileList.all(user.id).map((f) => [f.id, f]));
      const ids = page_id ? order : [...order, ...[...files.keys()].filter((id) => !uses.has(id))];
      const shared = (id) => pages[0]?.share_id && q.sharedFile.get(pages[0].share_id, id, user.id);
      return ids.flatMap((id) => {
        const f = files.get(id);
        if (!f && !(page_id && shared(id))) return [];
        const info = f ?? JSON.parse(shared(id).data);
        return [
          {
            id,
            ref: `nautila-file:${id}`,
            name: info.name,
            mime: info.mime,
            bytes: Math.round(((f ? (f.size ?? 0) : String(info.data ?? "").length) * 3) / 4),
            added_at: Number.isFinite(info.created_at) ? new Date(info.created_at).toISOString() : null,
            used_in: uses.get(id) ?? [],
            ...(f ? {} : { owner: "autre participant de la page partagée" }),
          },
        ];
      });
    },
  },
  {
    name: "get_file",
    description: "Renvoie le contenu d'un fichier joint (image ou document de moins de 5 Mo).",
    inputSchema: { type: "object", properties: { file_id: str() }, required: ["file_id"] },
    run(user, { file_id }) {
      const row = typeof file_id === "string" ? q.fileOf.get(user.id, file_id) : undefined;
      if (!row) throw new HttpError(404, "Fichier introuvable");
      if (row.data.length > 7_000_000) throw new HttpError(413, "Fichier trop volumineux pour être transmis");
      const file = JSON.parse(row.data);
      const mime = String(file.mime ?? "application/octet-stream");
      return mime.startsWith("image/")
        ? { content: [{ type: "image", data: file.data, mimeType: mime }] }
        : {
            content: [
              {
                type: "resource",
                resource: { uri: `nautila://file/${file.id}`, mimeType: mime, blob: file.data },
              },
            ],
          };
    },
  },
];

/**
 * Rendus déjà faits ou en cours, par contenu : un client MCP qui abandonne au bout de son délai puis
 * relance la même demande retrouve le rendu en cours (ou fini) au lieu d'en lancer un autre.
 */
const RENDER_WAIT = Math.max(1, num(env.RENDER_WAIT_MS, 45_000));
const RENDER_KEEP = 10 * MINUTE;
const RENDER_CACHE_BYTES = 64 * MB;
/** Taille au-delà de laquelle un rendu n'est pas renvoyé en entier (les clients MCP refusent les réponses énormes). */
const RENDER_REPLY_BYTES = num(env.RENDER_MAX_MB, 12) * MB;
const renders = new Map(); // clé → { promise, done, at, bytes }
const STILL_RENDERING = Symbol("rendu en cours");

function renderCached(key, task) {
  const now = Date.now();
  let total = 0;
  for (const [k, entry] of [...renders].reverse()) {
    if (!entry.done) continue;
    if (now - entry.at > RENDER_KEEP || total + entry.bytes > RENDER_CACHE_BYTES) renders.delete(k);
    else total += entry.bytes;
  }
  const hit = renders.get(key);
  if (hit) return hit.promise;
  const entry = { done: false, at: now, bytes: 0 };
  entry.promise = task().then(
    (result) => {
      entry.done = true;
      entry.at = Date.now();
      entry.bytes = (result.pdf?.length ?? 0) + (result.images ?? []).reduce((n, i) => n + i.png.length, 0);
      return result;
    },
    (err) => {
      renders.delete(key); // un échec n'est pas gardé : la relance réessaie
      throw err;
    },
  );
  renders.set(key, entry);
  return entry.promise;
}

/** Attend le rendu au plus RENDER_WAIT ; au-delà, il continue sur le serveur pour la relance. */
function renderWithin(promise) {
  let timer;
  return Promise.race([
    promise,
    new Promise((done) => (timer = setTimeout(() => done(STILL_RENDERING), RENDER_WAIT))),
  ]).finally(() => clearTimeout(timer));
}

/** Rendus en cours : un ou deux à la fois (Chromium est gourmand), les autres attendent. */
const RENDER_SLOTS = Math.max(1, num(env.RENDER_CONCURRENCY, 2));
let renderActive = 0;
const renderWaiting = [];
async function renderQueued(task) {
  if (renderActive >= RENDER_SLOTS) {
    if (renderWaiting.length >= 20) throw new HttpError(429, "Trop de rendus en attente, réessaie dans un instant");
    await new Promise((go) => renderWaiting.push(go));
  }
  renderActive++;
  try {
    return await task();
  } finally {
    renderActive--;
    renderWaiting.shift()?.();
  }
}

/** Rendu d'une page (voir server/render.mjs) : ligne de la page, style de texte, réglages d'impression, fichiers. */
async function renderPageOf(user, page, options) {
  const { renderPage, RenderUnavailable } = await import("./render.mjs");
  const record = (tbl, id) => {
    const row = id ? q.record.get(user.id, tbl, id) : undefined;
    try {
      return row ? JSON.parse(row.data) : null;
    } catch {
      return null;
    }
  };
  // Style de texte : celui de la page, sinon le style par défaut ("none" : aucun).
  let style = null;
  if (page.style_id !== "none") {
    style = record("styles", page.style_id);
    style ??=
      q.styleRows
        .all(user.id)
        .map((row) => JSON.parse(row.data))
        .find((s) => s.is_default) ?? null;
  }
  let textStyle = null;
  try {
    textStyle = style?.config ? JSON.parse(style.config) : null;
  } catch {
    /* style illisible : aucun */
  }
  let print = null;
  try {
    const setting = record("settings", "print");
    print = setting ? JSON.parse(setting.value) : null;
  } catch {
    /* réglages illisibles : ceux par défaut */
  }
  const list = q.pageList.all(user.id);
  const byId = new Map(list.map((p) => [p.id, p]));
  const trail = [];
  for (let p = byId.get(page.parent_id); p && trail.length < 20; p = byId.get(p.parent_id))
    trail.unshift(p.title || "Sans titre");
  const input = {
    page: {
      id: page.id,
      title: page.title ?? "",
      icon: page.icon ?? null,
      layout: page.layout ?? null,
      font: page.font ?? "sans",
      small_text: page.small_text ?? 0,
      full_width: page.full_width ?? 0,
      cover: typeof page.cover === "string" ? page.cover : null,
      tags: typeof page.tags === "string" ? page.tags : null,
      share_id: page.share_id ?? null,
    },
    ydoc: typeof page.ydoc === "string" && page.ydoc ? page.ydoc : null,
    importMd: typeof page.import_md === "string" ? page.import_md : null,
    textStyle,
    print,
    pages: list.map((p) => ({ id: p.id, title: p.title ?? "", icon: p.icon ?? null })),
    path: trail.join(" › "),
    lang: "fr",
  };
  const loadFile = (url) => {
    const m = /^nautila-file:([\w-]{1,64})$/.exec(url);
    if (!m) return null;
    const row =
      q.fileOf.get(user.id, m[1]) ?? (page.share_id ? q.sharedFile.get(page.share_id, m[1], user.id) : undefined);
    if (!row || row.data.length > 20_000_000) return null;
    const file = JSON.parse(row.data);
    return {
      name: String(file.name ?? ""),
      mime: String(file.mime ?? "application/octet-stream"),
      data: String(file.data ?? ""),
    };
  };
  const key = createHash("sha256").update(JSON.stringify([user.id, input, options])).digest("base64url");
  const job = renderCached(key, () =>
    renderQueued(() => renderPage({ staticDir: STATIC_DIR, input, loadFile, ...options })),
  );
  try {
    const result = await renderWithin(job);
    if (result === STILL_RENDERING)
      throw new HttpError(
        504,
        `Le rendu prend plus de ${Math.round(RENDER_WAIT / 1000)} s (premier lancement de Chromium, page longue ou grosses images, ou autres rendus en attente). Il continue sur le serveur : relance render_page avec les mêmes paramètres dans une trentaine de secondes, le résultat sera renvoyé dès qu'il est prêt.`,
      );
    return result;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (err instanceof RenderUnavailable) throw new HttpError(503, err.message);
    console.error(err);
    throw new HttpError(
      500,
      `Le rendu a échoué : ${String(err?.message ?? err)
        .split("\n")[0]
        .slice(0, 200)}`,
    );
  }
}

async function mcpMessage(user, msg) {
  const reply = (result) => ({ jsonrpc: "2.0", id: msg.id, result });
  const fail = (code, message) => ({ jsonrpc: "2.0", id: msg?.id ?? null, error: { code, message } });
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return fail(-32600, "invalid request");
  if (msg.id === undefined) return null; // notification : pas de réponse
  switch (msg.method) {
    case "initialize":
      return reply({
        protocolVersion: typeof msg.params?.protocolVersion === "string" ? msg.params.protocolVersion : "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "nautila", version: "0.1.0" },
        instructions:
          "Notes de cours, flashcards, quiz et devoirs de l'utilisateur dans Nautila. Lis les pages avant de créer des cartes ou des quiz à partir de leur contenu.",
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return fail(-32602, "unknown tool");
      try {
        const args = msg.params.arguments;
        const result = await tool.run(user, args && typeof args === "object" ? args : {});
        return reply(result?.content ? result : { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] });
      } catch (err) {
        if (!(err instanceof HttpError)) console.error(err);
        return reply({
          content: [{ type: "text", text: err instanceof HttpError ? err.message : "Erreur interne" }],
          isError: true,
        });
      }
    }
    default:
      return fail(-32601, "method not found");
  }
}

/** Lit un corps JSON, en refusant tout ce qui dépasse `limit` octets avant de l'avoir lu en entier. */
async function readJson(req, limit = MAX_BODY, allowArray = false) {
  if (Number(req.headers["content-length"]) > limit) throw new HttpError(413, "body too large");
  const raw = await new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= limit) return void chunks.push(chunk);
      chunks.length = 0;
      reject(new HttpError(413, "body too large"));
      discard(req);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
  try {
    const body = JSON.parse(raw.toString("utf8") || "{}");
    if (!body || typeof body !== "object" || (Array.isArray(body) && !allowArray)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, "invalid json");
  }
}

/**
 * Lit et jette la suite d'un corps refusé, pour que le client reçoive la réponse d'erreur au lieu
 * d'une connexion coupée en plein envoi ; au-delà de 64 Mo, la connexion est fermée.
 */
function discard(req) {
  if (req.discarding || req.complete || req.destroyed) return;
  req.discarding = true;
  let extra = 0;
  req.removeAllListeners("data");
  req.on("data", (chunk) => {
    if ((extra += chunk.length) > 64 * MB) req.destroy();
  });
  req.resume();
}

const bearer = (req) => /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];

/**
 * Compte associé à un jeton. Un jeton MCP n'est accepté que là où `kinds` le permet ;
 * un jeton resté inutilisé plus de TOKEN_TTL est supprimé.
 */
function authenticate(token, kinds = ["session"]) {
  const hash = token && token.length <= 200 ? sha(token) : null;
  const row = hash && q.byToken.get(hash);
  if (!row || !kinds.includes(row.token_kind)) throw new HttpError(401, "unauthorized");
  const now = Date.now();
  if (TOKEN_TTL > 0 && now - (row.token_used ?? 0) > TOKEN_TTL) {
    q.dropToken.run(hash);
    throw new HttpError(401, "unauthorized");
  }
  // Date de dernière utilisation : notée au plus une fois par heure, pour limiter les écritures.
  if (now - (row.token_used ?? 0) > 60 * MINUTE) q.touchToken.run(now, hash);
  return { user: { id: row.id, username: row.username }, hash };
}

/** Adresse du client ; X-Forwarded-For n'est cru que si TRUST_PROXY indique un relais de confiance. */
function clientIp(req) {
  if (PROXY_HOPS > 0) {
    const chain = String(req.headers["x-forwarded-for"] ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    // Chaque relais ajoute à droite l'adresse de celui qui lui parle : on compte depuis la droite.
    if (chain.length > 0) return chain[Math.max(0, chain.length - PROXY_HOPS)];
  }
  return req.socket.remoteAddress ?? "unknown";
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};

/** En-têtes de toutes les réponses. */
const SECURITY = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin",
};
/**
 * Politique de l'application web : scripts de l'origine seulement, WASM (SQLite, PDF),
 * styles en ligne (éditeur), images et médias de n'importe quel site (images insérées par
 * adresse). Connexions : ce serveur seulement (l'application qu'il sert se synchronise avec lui),
 * plus les origines de CSP_CONNECT_SRC pour qui synchronise cette application web avec un autre
 * serveur. Un script injecté ne peut donc pas envoyer les notes ailleurs.
 */
const CONNECT_EXTRA = (env.CSP_CONNECT_SRC ?? "")
  .split(/[\s,]+/)
  .map((o) => o.trim().replace(/\/+$/, ""))
  .filter((o) => /^https?:\/\/[\w.-]+(:\d+)?$/.test(o));
const APP_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https: http:",
  "media-src 'self' data: blob: https: http:",
  "font-src 'self' data:",
  `connect-src 'self' ${CONNECT_EXTRA.map((o) => `${o} `).join("")}data: blob:`,
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");
const HTML_HEADERS = {
  "Content-Security-Policy": APP_CSP,
  "Permissions-Policy": "camera=(), geolocation=(), payment=(), usb=(), microphone=(self)",
};
const API_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Cache-Control": "no-store",
};

/** Types qu'un fichier joint peut garder quand il est affiché : images matricielles, audio, vidéo, PDF. */
const INLINE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "application/pdf",
]);
function inlineType(mime) {
  const type = String(mime ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  return INLINE_TYPES.has(type) || /^(audio|video)\/[a-z0-9.+-]+$/.test(type) ? type : null;
}

/**
 * Sert un fichier joint, dont le type a été choisi par le client qui l'a envoyé : seuls les
 * types sans danger sont affichés ; le reste (HTML, SVG, XML…) est proposé au téléchargement.
 * La réponse est isolée (sandbox) même si un navigateur l'ouvrait comme une page.
 */
function sendFile(res, record, headers) {
  const file = JSON.parse(record.data);
  const body = Buffer.from(String(file.data ?? ""), "base64");
  const type = inlineType(file.mime);
  const name = String(file.name ?? "").slice(0, 200) || "fichier";
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  let encoded;
  try {
    encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  } catch {
    encoded = encodeURIComponent(ascii); // nom mal formé (moitié de caractère Unicode)
  }
  res.writeHead(200, {
    ...SECURITY,
    ...headers,
    "Content-Type": type ?? "application/octet-stream",
    "Content-Disposition": `${type ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encoded}`,
    "Content-Security-Policy": "sandbox; default-src 'none'",
    "Content-Length": body.length,
    "Cache-Control": "private, max-age=3600",
  });
  res.end(body);
}

async function serveStatic(res, pathname) {
  let path;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, "bad request");
  }
  if (path.includes("\0")) throw new HttpError(400, "bad request");
  let file = normalize(join(STATIC_DIR, path));
  if (file !== STATIC_DIR && !file.startsWith(STATIC_DIR + sep)) throw new HttpError(403, "forbidden");
  const found = await stat(file).then(
    (s) => s.isFile(),
    () => false,
  );
  if (!found) {
    // Fichier versionné disparu (ancienne version de l'application) : surtout pas la page
    // d'entrée à sa place, qu'un navigateur ou le service worker prendrait pour un script.
    if (path.startsWith("/assets/")) throw new HttpError(404, "not found");
    // Toute autre adresse inconnue renvoie l'application (elle gère ses propres routes).
    file = join(STATIC_DIR, "index.html");
  }
  const body = await readFile(file).catch(() => null);
  if (!body) throw new HttpError(404, "not found");
  const type = MIME[extname(file)] ?? "application/octet-stream";
  res.writeHead(200, {
    ...SECURITY,
    ...(type.startsWith("text/html") ? HTML_HEADERS : {}),
    "Content-Type": type,
    "Cache-Control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
  });
  res.end(body);
}

/** En-têtes CORS d'une réponse d'API, selon l'origine de la requête. */
function corsHeaders(req) {
  const origin = req.headers.origin;
  if (!CORS_ORIGINS) return { "Access-Control-Allow-Origin": "*" };
  return origin && CORS_ORIGINS.has(origin)
    ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" }
    : { Vary: "Origin" };
}
const PREFLIGHT = {
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};

/**
 * Chemin d'API ou du connecteur tel qu'il a été envoyé : rien que des segments `[\w-]`. Le parseur
 * d'URL transforme `\` en `/` et résout `%2e%2e` ou `..` : sans ce contrôle, un identifiant forgé
 * (`<id>\delete`, `%2e%2e\logout`) atteindrait une autre route que celle visée par l'application.
 */
const API_PATH = /^(?:\/[\w-]+)+$/;

async function handle(req, res) {
  let path;
  try {
    path = new URL(req.url, "http://x").pathname;
  } catch {
    path = "/";
  }
  const isMcp = path === "/mcp" || path.startsWith("/mcp/");
  const isApi = path.startsWith("/api/");
  // Les pages publiques ne sont lues que par l'application servie ici : pas besoin de CORS.
  const cors = (isApi && !path.startsWith("/api/public/")) || isMcp ? corsHeaders(req) : {};
  const send = (status, body) => {
    res.writeHead(status, { ...SECURITY, ...API_HEADERS, "Content-Type": "application/json; charset=utf-8", ...cors });
    res.end(JSON.stringify(body));
  };
  const ip = ipKey(clientIp(req));

  if ((isApi || isMcp) && (String(req.url).split("?")[0] !== path || !API_PATH.test(path)))
    throw new HttpError(400, "bad path");

  if ((isApi || isMcp) && req.method === "OPTIONS")
    return void res.writeHead(204, { ...SECURITY, ...cors, ...PREFLIGHT }).end();

  if (isMcp) {
    if (req.method !== "POST") throw new HttpError(405, "method not allowed");
    // Le jeton vient de l'en-tête Authorization, ou de l'adresse (/mcp/<jeton>) pour les clients
    // sans en-tête (claude.ai). Cette adresse n'est jamais journalisée par ce serveur.
    const token = bearer(req) ?? (path.length > 5 ? path.slice(5) : undefined);
    // Les jetons de session restent acceptés : les connecteurs créés avant les jetons MCP en utilisent un.
    const { user } = authenticate(token, ["mcp", "session"]);
    if (!mcpHits.take(user.id)) throw new HttpError(429, "too many requests");
    const body = await readJson(req, MCP_BODY, true);
    if (!Array.isArray(body)) {
      const out = await mcpMessage(user, body);
      return out === null ? void res.writeHead(202, { ...SECURITY, ...cors }).end() : send(200, out);
    }
    // Requête groupée : quelques messages au plus, chacun compté dans la limite par minute.
    const out = (
      await Promise.all(
        body.map((m, i) => {
          if (i >= MCP_BATCH || (i > 0 && !mcpHits.take(user.id)))
            return m?.id === undefined
              ? null
              : {
                  jsonrpc: "2.0",
                  id: m.id,
                  error: { code: -32000, message: i >= MCP_BATCH ? "batch too large" : "too many requests" },
                };
          return mcpMessage(user, m);
        }),
      )
    ).filter(Boolean);
    if (out.length === 0) return void res.writeHead(202, { ...SECURITY, ...cors }).end();
    return send(200, out);
  }
  if (!isApi) {
    if (STATIC_DIR && (req.method === "GET" || req.method === "HEAD")) return await serveStatic(res, path);
    throw new HttpError(404, "not found");
  }
  if (path === "/api/health") return send(200, { ok: true, registration: REGISTRATION });

  // Page publique : lecture seule, sans compte. Seuls le contenu et les fichiers qu'il utilise sont servis.
  const pub = /^\/api\/public\/([\w-]+)(?:\/file\/([\w-]+))?$/.exec(path);
  if (pub && req.method === "GET") {
    if (!publicHits.take(ip)) throw new HttpError(429, "too many requests");
    const row = q.share.get(pub[1]);
    if (!row?.public) throw new HttpError(404, "not found");
    if (!pub[2]) return send(200, { title: row.title, ydoc: shareState(row) });
    if (!citesFile(row, pub[2])) throw new HttpError(404, "not found");
    const record = q.sharedFile.get(row.id, pub[2], row.owner_id);
    if (!record) throw new HttpError(404, "not found");
    return sendFile(res, record, {});
  }
  // Fichier d'une page partagée, pour ses participants (il est dans le compte de celui qui l'a ajouté).
  const sharedFile = /^\/api\/share\/([\w-]+)\/file\/([\w-]+)$/.exec(path);
  if (sharedFile && req.method === "GET") {
    const { user } = authenticate(bearer(req));
    const { share: row } = shareAccess(sharedFile[1], user);
    if (!citesFile(row, sharedFile[2])) throw new HttpError(404, "not found");
    const record = q.sharedFile.get(row.id, sharedFile[2], row.owner_id);
    if (!record) throw new HttpError(404, "not found");
    return sendFile(res, record, cors);
  }
  const stream = /^\/api\/share\/([\w-]+)\/stream$/.exec(path);
  if (stream && req.method === "GET") {
    const auth = authenticate(bearer(req));
    const { share, role } = shareAccess(stream[1], auth.user, { join: "open" });
    return shareStream(openRoom(share, auth.user), req, res, auth, role, { ...SECURITY, ...cors });
  }
  if (req.method !== "POST") throw new HttpError(405, "method not allowed");

  if (path === "/api/register" || path === "/api/login") {
    const body = await readJson(req, AUTH_BODY);
    return send(200, path === "/api/register" ? await register(body, ip) : await login(body, ip));
  }
  const auth = authenticate(bearer(req));
  const { user } = auth;
  switch (path) {
    case "/api/logout":
      q.dropToken.run(auth.hash);
      closeRevokedStreams();
      return send(200, { ok: true });
    case "/api/logout-others": {
      // Toutes les autres sessions et tous les jetons MCP : l'un d'eux a pu être créé depuis un appareil volé.
      const mcp = q.otherMcp.get(user.id, auth.hash).n;
      const revoked = Number(q.dropOtherTokens.run(user.id, auth.hash).changes);
      closeRevokedStreams();
      return send(200, { ok: true, revoked: revoked - mcp, mcp });
    }
    case "/api/password":
      return send(200, await changePassword(auth, await readJson(req, AUTH_BODY), ip));
    case "/api/sync":
      return send(200, sync(user, await readJson(req)));
    case "/api/edits/claim":
      return send(200, claimEdits(auth, await readJson(req, SMALL_BODY)));
    case "/api/token": {
      // Jeton du connecteur MCP : distinct des sessions, refusé ailleurs que sur /mcp.
      const token = issueToken(user.id, "mcp");
      q.trimMcpTokens.run(user.id, user.id);
      return send(200, { token });
    }
    case "/api/tokens":
      return send(200, { tokens: q.mcpTokens.all(user.id) });
    case "/api/token/revoke": {
      const { id } = await readJson(req, SMALL_BODY);
      if (typeof id !== "string" || !/^[0-9a-f]{16}$/.test(id)) throw new HttpError(400, "invalid token");
      return send(200, { ok: true, revoked: Number(q.dropMcpToken.run(user.id, id).changes) });
    }
    case "/api/share":
      return send(200, createShare(user, await readJson(req, SHARE_BODY)));
    case "/api/shares/state":
      return send(200, sharesState(user, await readJson(req, 2 * MB)));
  }
  const share =
    /^\/api\/share\/([\w-]+)(?:\/(update|awareness|delete|public|access|member|leave|invite|preview))?$/.exec(path);
  if (!share) throw new HttpError(404, "not found");
  const [, id, action] = share;
  if (action === "delete") {
    deleteShare(ownedShare(id, user));
    return send(200, { ok: true });
  }
  if (action === "access" || action === "member") {
    ownedShare(id, user);
    const body = await readJson(req, SMALL_BODY);
    if (action === "access") {
      if (body.access !== "edit" && body.access !== "view") throw new HttpError(400, "invalid access");
      q.setAccess.run(body.access, id);
    } else {
      // role : "edit", "view", "none" (retiré) ou null (suit le réglage général).
      if (![null, "edit", "view", "none"].includes(body.role)) throw new HttpError(400, "invalid role");
      q.setMember.run(body.role, id, Number(body.user) || 0);
    }
    refreshRoles(id);
    return send(200, { access: q.share.get(id).access, members: q.members.all(id) });
  }
  if (action === "public") {
    ownedShare(id, user);
    const enabled = (await readJson(req, SMALL_BODY)).public === true;
    q.setPublic.run(enabled ? 1 : 0, id);
    return send(200, { public: enabled });
  }
  if (action === "invite") {
    // Nouveau secret d'invitation : l'ancien lien ne permet plus de rejoindre ; les participants restent.
    ownedShare(id, user);
    const invite = randomBytes(16).toString("base64url");
    q.setInvite.run(invite, id);
    return send(200, { invite });
  }
  if (action === "leave") {
    // Un participant quitte la page : il n'y a plus accès, et ses fichiers n'y sont plus servis.
    const row = q.share.get(id);
    if (!row) throw new HttpError(404, "share not found");
    if (row.owner_id === user.id) throw new HttpError(400, "owner cannot leave");
    q.leave.run(id, user.id, Date.now());
    q.dropMemberFiles.run(id, user.id);
    refreshRoles(id);
    return send(200, { ok: true });
  }
  const body = await readJson(req, action === "update" ? SHARE_BODY : SMALL_BODY);
  const invite = typeof body.invite === "string" ? body.invite : undefined;
  if (action === "preview") {
    // Aperçu d'une invitation, sans rien changer : titre et propriétaire, si ce compte peut la rejoindre.
    const row = q.share.get(id);
    if (!row) throw new HttpError(404, "share not found");
    const role = roleOf(row, user);
    const member = role !== "none" && (role === "owner" || !!q.member.get(id, user.id));
    const removed = q.member.get(id, user.id)?.role === "none";
    if (!member && (removed || !invited(row, invite))) throw new HttpError(403, "forbidden");
    return send(200, { title: row.title, owner: q.ownerName.get(row.owner_id)?.username ?? "", member });
  }
  // Lire ou modifier : le droit du compte est vérifié à chaque requête.
  const { share: row, role } = shareAccess(id, user, {
    write: action === "update",
    join: action ? undefined : "link",
    invite,
  });
  if (action === "update") return send(200, shareUpdate(openRoom(row, user), body, user));
  if (action === "awareness") {
    // Personne n'est connecté à une salle fermée : rien à relayer.
    const room = rooms.get(id);
    if (room) relayAwareness(room, user, role, body);
    return send(200, { ok: true });
  }
  return send(200, {
    title: row.title,
    owner: role === "owner",
    role,
    access: row.access,
    public: !!row.public,
    members: role === "owner" ? q.members.all(id) : undefined,
    // Le secret d'invitation, pour que le lien donné par l'application reste valable.
    invite: row.invite ?? undefined,
    ydoc: Buffer.from(Y.encodeStateAsUpdate(shareDoc(row))).toString("base64"),
  });
}

const server = createServer(async (req, res) => {
  try {
    await handle(req, res);
  } catch (err) {
    // Aucun détail interne dans la réponse ; l'adresse demandée (qui peut contenir un jeton) n'est pas journalisée.
    if (!(err instanceof HttpError)) console.error(err);
    if (res.headersSent) return void res.end();
    // Corps pas encore lu (refus avant lecture) : jeté, sauf s'il est annoncé démesuré.
    if (!(Number(req.headers["content-length"]) > MAX_BODY + 64 * MB)) discard(req);
    const isApi = /^\/(api|mcp)(\/|$)/.test(req.url ?? "");
    const cors = isApi && !(req.url ?? "").startsWith("/api/public/") ? corsHeaders(req) : {};
    res.writeHead(err instanceof HttpError ? err.status : 500, {
      ...SECURITY,
      ...API_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      ...cors,
    });
    res.end(JSON.stringify({ error: err instanceof HttpError ? err.message : "server error" }));
  }
});

// Ménage régulier : salles ouvertes par une simple requête, compteurs, jetons expirés, vieilles suppressions.
let lastPurge = 0;
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) if (room.clients.size === 0 && now - room.used > MINUTE) closeRoom(room);
  for (const counter of COUNTERS) counter.purge(now);
  if (now - lastPurge < 60 * MINUTE) return;
  lastPurge = now;
  if (TOKEN_TTL > 0 && q.expireTokens.run(now - TOKEN_TTL).changes > 0) closeRevokedStreams();
  if (TOMBSTONE_TTL > 0) q.purgeTombstones.run(now - TOMBSTONE_TTL);
}, 30_000).unref();

// À l'arrêt, les pages partagées ouvertes sont enregistrées avant de quitter.
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => {
    for (const room of rooms.values()) persistRoom(room);
    process.exit(0);
  });

server.listen(PORT, () =>
  console.log(
    `Nautila : serveur à l'écoute sur le port ${server.address().port} (inscriptions : ${REGISTRATION}` +
      `${PROXY_HOPS ? `, relais de confiance : ${PROXY_HOPS}` : ""})`,
  ),
);
