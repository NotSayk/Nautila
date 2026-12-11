/**
 * Typographie du document exporté (HTML, impression, PDF), appliquée au rendu sans toucher au texte
 * enregistré.
 *
 * Français : les espaces ordinaires qui entourent la ponctuation haute deviennent
 * insécables, pour qu'aucune ligne ne commence par « : », « ; », « ! », « ? » ou « » », ni ne finisse
 * par « « » :
 *
 * - espace avant « : » → espace insécable (U+00A0) ;
 * - espace avant « ; », « ! », « ? » → espace fine insécable (U+202F) ;
 * - espace après « « » et avant « » » → espace fine insécable (U+202F).
 *
 * Seules les espaces déjà présentes sont remplacées (rien n'est ajouté). Le code (en ligne et en
 * bloc), les formules, les URL et ce qui n'est pas suivi d'une espace (10:30, a?b) restent intacts.
 *
 * Coupure des mots (style hyphenate) : dans le texte courant seulement (paragraphes, listes,
 * citations ; pas les titres, tableaux, légendes, sommaire ni le code), les coupures possibles d'après
 * les motifs du français sont marquées par un trait d'union conditionnel (U+00AD), trois lettres au
 * moins de chaque côté. Elles valent dans tous les navigateurs, même sans dictionnaire de césure
 * (Chromium d'une image Docker, par exemple) ; les autres langues gardent la césure du navigateur.
 */
import { hyphenateSync } from "hyphen/fr";

const NBSP = "\u00a0";
const NNBSP = "\u202f";
/** Espaces remplacées (pas les sauts de ligne). */
const SPACES = "[ \\t\\u00a0\\u202f]+";
/**
 * Après la ponctuation : fin, espace ou autre ponctuation (pas une lettre, un chiffre, une barre…) ;
 * « & » : guillemet échappé (&quot;) dans le HTML.
 */
const END = "(?=$|[\\s\\u00a0\\u202f.,;:!?»)\\]}'\"…&])";
// (« :: » n'est pas de la ponctuation : opérateur de code écrit hors du code)
const COLON = new RegExp(`${SPACES}:(?!:)${END}`, "gu");
const HIGH = new RegExp(`${SPACES}([;!?])${END}`, "gu");
const OPEN = new RegExp(`«${SPACES}`, "gu");
const CLOSE = new RegExp(`${SPACES}»`, "gu");
/** Adresses, laissées telles quelles. */
const URL = /\b(?:https?:\/\/|ftp:\/\/|mailto:|www\.)[^\s<>"«»]+/giu;

/** Langue du document à laquelle s'applique la typographie française. */
export const isFrench = (lang: string | null | undefined) => /^fr(-|$)/i.test(lang ?? "");

function spaces(text: string): string {
  return text
    .replace(COLON, `${NBSP}:`)
    .replace(HIGH, `${NNBSP}$1`)
    .replace(OPEN, `«${NNBSP}`)
    .replace(CLOSE, `${NNBSP}»`);
}

/** Espaces insécables d'un texte brut (en-têtes, pieds, légendes…), hors URL. */
export function frenchSpaces(text: string): string {
  if (!/[:;!?«»]/.test(text)) return text;
  let out = "";
  let last = 0;
  for (const m of text.matchAll(URL)) {
    out += spaces(text.slice(last, m.index));
    out += m[0];
    last = m.index! + m[0].length;
  }
  return out + spaces(text.slice(last));
}

/** Balises en ligne : le texte continue de part et d'autre (« **mot** : »). */
const INLINE = new Set("a strong b em i u s span sup sub mark small abbr del ins".split(" "));
/** Contenu laissé tel quel. */
const SKIP = new Set(["code", "pre", "kbd", "samp", "script", "style", "math", "svg", "textarea", "title"]);
/** Texte courant (mots coupés), sauf dans ce qui suit. */
const RUNNING = new Set(["p", "li", "blockquote", "dd"]);
const NO_HYPHENS = new Set("h1 h2 h3 h4 h5 h6 td th figcaption nav summary caption header".split(" "));
const VOID = new Set("area base br col embed hr img input link meta source track wbr".split(" "));
const TRAIL = /[ \t\u00a0\u202f]+$/u;
const LEAD = /^[ \t\u00a0\u202f]+/u;
const STARTS = new RegExp(`^([:;!?])${END}|^»`, "u");

export const SOFT_HYPHEN = "\u00ad";
/** Lettres au moins de chaque côté d'une coupure. */
const MIN_SIDE = 3;
const WORD = /[\p{L}\p{M}'’]+/gu;
const LETTER = /[\p{L}\p{M}]/gu;

/** Minuscule suivie d'une majuscule : un nom composé à la manière du code (« PasswordResetService »). */
const CAMEL = /(?<=\p{Ll})(?=\p{Lu})/u;
const CAMEL_ALL = /(?<=\p{Ll})(?=\p{Lu})/gu;
/** Lettres d'un nom composé à la manière du code à partir desquelles on le coupe entre ses mots. */
const CAMEL_MIN = 16;
/** Coupure sans trait d'union (l'élément HTML, qui ne passe pas dans le texte copié). */
export const BREAK = "<wbr>";

/**
 * Coupures possibles d'un mot (motifs du français), trois lettres au moins de chaque côté. Un nom
 * composé à la manière du code (une majuscule après le début : « CodeIgniter », « HTTPRequest ») n'est
 * pas coupé selon les motifs ; s'il est long (un nom de classe), seulement entre ses mots, sans trait
 * d'union (`BREAK`, du HTML), pour qu'on ne le lise pas comme deux mots.
 */
export function hyphenateWord(word: string): string {
  const letters = word.match(LETTER)?.length ?? 0;
  if (letters < 2 * MIN_SIDE) return word;
  if (/.\p{Lu}/u.test(word.replace(/^[^\p{L}]+/u, ""))) {
    if (letters < CAMEL_MIN || !CAMEL.test(word)) return word;
    return keepBreaks(word.split(CAMEL_ALL), letters, BREAK);
  }
  const parts = hyphenateSync(word, { hyphenChar: SOFT_HYPHEN, minWordLength: 2 * MIN_SIDE }).split(SOFT_HYPHEN);
  return keepBreaks(parts, letters, SOFT_HYPHEN);
}

/** Recolle les morceaux d'un mot, avec `mark` aux coupures qui laissent assez de lettres de chaque côté. */
function keepBreaks(parts: string[], letters: number, mark: string): string {
  let out = parts[0];
  let before = out.match(LETTER)?.length ?? 0;
  for (const part of parts.slice(1)) {
    if (before >= MIN_SIDE && letters - before >= MIN_SIDE) out += mark;
    out += part;
    before += part.match(LETTER)?.length ?? 0;
  }
  return out;
}

/** Coupures possibles des mots d'un texte HTML échappé, hors URL et entités. */
export function hyphenateText(text: string): string {
  let out = "";
  let last = 0;
  const words = (chunk: string) =>
    chunk.replace(WORD, (w, at: number) => (chunk[at - 1] === "&" ? w : hyphenateWord(w)));
  for (const m of text.matchAll(URL)) {
    out += words(text.slice(last, m.index));
    out += m[0];
    last = m.index! + m[0].length;
  }
  return out + words(text.slice(last));
}

export type Typesetting = {
  /** Espaces insécables du français. */
  french?: boolean;
  /** Coupures des mots du texte courant (motifs du français). */
  hyphenate?: boolean;
};

/**
 * Typographie d'un fragment HTML produit par l'export (texte échappé, balises bien formées) :
 * appliquée au texte entre les balises (à travers les balises en ligne pour les espaces), jamais dans
 * le code, les formules ni les dessins.
 */
export function typesetHtml(html: string, options: Typesetting): string {
  if (!options.french && !options.hyphenate) return html;
  const parts = html.split(/(<[^>]*>)/);
  /** Balises ouvertes (noms). */
  const open: string[] = [];
  let skip = 0;
  let running = 0;
  let noHyphens = 0;
  const count = (name: string, delta: number) => {
    if (SKIP.has(name)) skip += delta;
    if (RUNNING.has(name)) running += delta;
    if (NO_HYPHENS.has(name)) noHyphens += delta;
  };
  /** Dernier morceau de texte du même passage (rien entre eux que des balises en ligne). */
  let previous = -1;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (i % 2 === 1) {
      const tag = /^<(\/?)([a-zA-Z][\w-]*)/.exec(part);
      if (!tag) continue;
      const name = tag[2].toLowerCase();
      if (tag[1] === "/") {
        const at = open.lastIndexOf(name);
        if (at >= 0) for (const n of open.splice(at)) count(n, -1);
      } else if (!VOID.has(name) && !part.endsWith("/>")) {
        // Intertitre (p.lead) : pas de coupure, comme un titre.
        const lead = name === "p" && /\sclass="[^"]*\blead\b/.test(part);
        open.push(lead ? "summary" : name);
        count(lead ? "summary" : name, 1);
      }
      if (SKIP.has(name) || !INLINE.has(name)) previous = -1;
      continue;
    }
    if (skip || !part) continue;
    let text = options.french ? frenchSpaces(part) : part;
    // Ponctuation au début d'un morceau, espace à la fin du précédent (« <strong>mot </strong>: »).
    if (options.french && previous >= 0) {
      const before = parts[previous];
      if (TRAIL.test(before) && STARTS.test(text)) {
        parts[previous] = before.replace(TRAIL, "");
        text = (text[0] === ":" ? NBSP : NNBSP) + text;
      } else if (before.endsWith("«") && LEAD.test(text)) {
        parts[previous] = `${before}${NNBSP}`;
        text = text.replace(LEAD, "");
      }
    }
    if (options.hyphenate && running && !noHyphens) text = hyphenateText(text);
    parts[i] = text;
    if (text) previous = i;
  }
  return parts.join("");
}

/** Espaces insécables du français dans un fragment HTML (voir typesetHtml). */
export const frenchHtml = (html: string) => typesetHtml(html, { french: true });
