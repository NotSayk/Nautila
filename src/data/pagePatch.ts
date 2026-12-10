/**
 * Opérations sur les blocs d'une page demandées par un connecteur IA (outils update_page et
 * edit_page du serveur, voir server/pagePatch.mjs) : chacune retire des blocs de premier niveau et
 * met à leur place (ou après le bloc `after`, au début si null) les blocs d'un texte Markdown. Les
 * blocs qu'aucune opération ne vise restent tels quels, avec leurs dessins, largeurs et identifiants.
 */
export type PatchOp = { remove: string[]; after: string | null; markdown: string };

/** Lit les opérations reçues ; null si elles sont mal formées (la modification est alors ignorée). */
export function cleanPatch(raw: unknown): PatchOp[] | null {
  if (!Array.isArray(raw)) return null;
  const ops: PatchOp[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") return null;
    const { remove, after, markdown } = r as Record<string, unknown>;
    if (!Array.isArray(remove) || !remove.every((id) => typeof id === "string")) return null;
    if (after !== null && typeof after !== "string") return null;
    if (typeof markdown !== "string") return null;
    ops.push({ remove: remove as string[], after: after as string | null, markdown });
  }
  return ops;
}

/** Préfixe des images désignées par leur bloc (images sans fichier joint ni URL du web). */
export const BLOCK_REF = "nautila-block:";

type Block = { id?: string; type: string; props?: Record<string, unknown>; children?: Block[] };

/** Remplace les adresses nautila-block: des images par celles des blocs désignés (`urlOf`). */
export function resolveBlockRefs<T extends Block>(blocks: T[], urlOf: (id: string) => string | undefined): T[] {
  return blocks.map((b) => {
    const url = b.props?.url;
    const resolved =
      typeof url === "string" && url.startsWith(BLOCK_REF) ? urlOf(url.slice(BLOCK_REF.length)) : undefined;
    return {
      ...b,
      ...(resolved !== undefined ? { props: { ...b.props, url: resolved } } : {}),
      ...(b.children ? { children: resolveBlockRefs(b.children, urlOf) } : {}),
    };
  });
}

/** Adresse de l'image d'un bloc, cherchée dans tout l'arbre. */
export function blockUrl(blocks: Block[], id: string): string | undefined {
  for (const b of blocks) {
    if (b.id === id) return typeof b.props?.url === "string" ? b.props.url : undefined;
    const inner = b.children ? blockUrl(b.children, id) : undefined;
    if (inner !== undefined) return inner;
  }
  return undefined;
}

/**
 * Applique les opérations à une liste de blocs (rendu sans éditeur, voir render/render.ts).
 * `toBlocks` : blocs d'un texte Markdown.
 */
export function applyPatchToBlocks<T extends Block>(blocks: T[], ops: PatchOp[], toBlocks: (md: string) => T[]): T[] {
  let out = [...blocks];
  for (const op of ops) {
    const added = op.markdown.trim() ? resolveBlockRefs(toBlocks(op.markdown), (id) => blockUrl(blocks, id)) : [];
    const gone = new Set(op.remove);
    const first = out.findIndex((b) => b.id !== undefined && gone.has(b.id));
    let at: number;
    if (first >= 0) at = first;
    else if (op.after === null) at = 0;
    else {
      const ref = out.findIndex((b) => b.id === op.after);
      at = ref >= 0 ? ref + 1 : out.length;
    }
    const before = out.slice(0, at).filter((b) => b.id === undefined || !gone.has(b.id));
    const rest = out.slice(at).filter((b) => b.id === undefined || !gone.has(b.id));
    out = [...before, ...added, ...rest];
  }
  return out;
}
