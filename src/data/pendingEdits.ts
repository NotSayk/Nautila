import * as Y from "yjs";
import { fromBase64 } from "../util/base64";
import { DOC_THEMES, type DocTheme } from "../editor/docStyle";
import { cleanPatch, type PatchOp } from "./pagePatch";
import { pageLayout, type PageLayout } from "./pages";

/**
 * Modifications d'une page existante demandées par un connecteur IA (outil `update_page` du serveur).
 * Le serveur ne sait pas écrire dans le document d'une page : il les range dans `import_md`, derrière
 * ce repère, et l'application les applique comme une vraie édition à l'ouverture de la page (ou tout
 * de suite si elle est ouverte). Chaque modification a un identifiant, noté dans le document une fois
 * appliquée (carte `EDITS_MAP`) : un autre appareil ou un participant ne l'applique pas une seconde
 * fois, et le serveur sait lesquelles restent à faire.
 *
 * Deux appareils qui appliqueraient la même modification créeraient chacun leurs blocs, et la fusion
 * des documents les garderait tous (texte en double, blocs ajoutés en fin de page). L'éditeur ne
 * l'applique donc que si son document contient la version sur laquelle le serveur l'a calculée
 * (`sv`, voir `covers`), et si le serveur la lui confie (sync/engine.ts, `claimEdits`).
 */
export const EDITS_MARK = "<!--nautila-edits-->";
export const EDITS_MAP = "nautila-edits";

export type PendingEdit = {
  id: string;
  /** "replace" : le Markdown remplace tout le contenu ; "append" : il s'ajoute à la fin. */
  mode?: "replace" | "append";
  markdown?: string;
  /** Opérations sur les blocs (update_page et edit_page), voir pagePatch.ts : le reste de la page est gardé. */
  patch?: PatchOp[];
  /** Format demandé (null : page libre) ; absent : inchangé. */
  layout?: PageLayout | null;
  /** Thème du style du document (null : celui de l'application). */
  theme?: DocTheme | string | null;
  /** Valeurs du style du document à fusionner (null : toutes retirées). Voir editor/docStyle.ts. */
  style?: Record<string, unknown> | null;
  /**
   * Version du document sur laquelle le serveur a calculé la modification (vecteur d'état Yjs, en
   * base64) ; absente : serveur plus ancien, appliquée telle quelle.
   */
  sv?: string;
};

/** `base` : contenu d'une page jamais ouverte (Markdown, ou avec les repères HTML/blocs de l'import). */
export type PendingEdits = { base: string | null; edits: PendingEdit[] };

function cleanEdit(raw: unknown): PendingEdit | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) return null;
  const edit: PendingEdit = { id: r.id };
  if ((r.mode === "replace" || r.mode === "append") && typeof r.markdown === "string") {
    edit.mode = r.mode;
    edit.markdown = r.markdown;
  }
  const patch = cleanPatch(r.patch);
  if (patch) edit.patch = patch;
  if (r.layout === null || pageLayout(r.layout)) edit.layout = pageLayout(r.layout);
  // (un thème inconnu de cette version, ajouté depuis, est gardé : le rendu prend alors le thème habituel)
  if (r.theme === null || DOC_THEMES.includes(r.theme as DocTheme) || (typeof r.theme === "string" && /^[a-z0-9-]{1,40}$/.test(r.theme)))
    edit.theme = r.theme as DocTheme | null;
  if (r.style === null || (r.style && typeof r.style === "object" && !Array.isArray(r.style)))
    edit.style = r.style as Record<string, unknown> | null;
  if (typeof r.sv === "string" && r.sv.length <= 100_000) edit.sv = r.sv;
  return edit;
}

/** Lit le contenu en attente d'une page ; null s'il ne porte pas de modifications. */
export function readPendingEdits(stored: string | null | undefined): PendingEdits | null {
  if (!stored?.startsWith(EDITS_MARK)) return null;
  try {
    const raw = JSON.parse(stored.slice(EDITS_MARK.length)) as { base?: unknown; edits?: unknown };
    const edits = Array.isArray(raw.edits) ? raw.edits.map(cleanEdit).filter((e): e is PendingEdit => !!e) : [];
    return { base: typeof raw.base === "string" ? raw.base : null, edits };
  } catch {
    return { base: null, edits: [] };
  }
}

const appliedMap = (doc: Y.Doc) => doc.getMap<number>(EDITS_MAP);

/** Modifications pas encore appliquées à ce document. */
export const editsToApply = (doc: Y.Doc, edits: PendingEdit[]) => edits.filter((e) => !appliedMap(doc).has(e.id));

/**
 * Le document contient-il la version `sv` (vecteur d'état) ? Sinon, la modification viserait des blocs
 * qu'il n'a pas encore reçus : appliquée maintenant, elle ajouterait son texte à côté de l'ancien.
 */
export function covers(doc: Y.Doc, sv: string | undefined): boolean {
  if (!sv) return true;
  let wanted: Map<number, number>;
  try {
    wanted = Y.decodeStateVector(fromBase64(sv));
  } catch {
    return true;
  }
  const have = Y.decodeStateVector(Y.encodeStateVector(doc));
  for (const [client, clock] of wanted) if ((have.get(client) ?? 0) < clock) return false;
  return true;
}

/** Note dans le document qu'une modification est faite. */
export function markApplied(doc: Y.Doc, id: string) {
  appliedMap(doc).set(id, Date.now());
}

/** Modifications en attente lues à l'ouverture d'une page, appliquées par son éditeur. */
export const pendingEdits = new Map<string, PendingEdit[]>();

/** Événement (détail : identifiant de la page) : de nouvelles modifications sont arrivées par la synchronisation. */
export const PENDING_EDITS_EVENT = "nautila-pending-edits";
