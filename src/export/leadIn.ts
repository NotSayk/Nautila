/**
 * Intertitres écrits en paragraphe : une ligne courte, entièrement en gras (« **Architecture** »).
 * Comme un titre, ils restent avec ce qui les suit en bas d'une page, à l'export (html.ts) comme sur
 * les feuilles (Sheet.tsx). De même pour un paragraphe court qui finit par « : » et annonce un bloc
 * de code, un tableau ou une liste (« Pour créer la table, lancez : »).
 *
 * Blocs de code : un petit bloc (SMALL_CODE lignes au plus) n'est jamais coupé entre deux pages ; un
 * plus long garde au moins CODE_LINES lignes de chaque côté de la coupure.
 */

/** Longueur au-delà de laquelle un paragraphe en gras n'est plus un intertitre. */
export const LEAD_MAX = 80;

/** Version DOM, pour le contenu affiché d'un paragraphe de l'éditeur. */
export function isLeadInElement(content: Element): boolean {
  const text = content.textContent ?? "";
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > LEAD_MAX || text.includes("\n")) return false;
  const walker = content.ownerDocument.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode())
    if (n.textContent?.trim() && !n.parentElement?.closest("strong, b")) return false;
  return true;
}

/** Longueur au-delà de laquelle un paragraphe qui finit par « : » n'est plus une simple annonce. */
export const ANNOUNCE_MAX = 200;

/** Paragraphe court qui annonce ce qui suit : il finit par « : ». */
export const isAnnounceText = (text: string) => {
  const t = text.trim();
  return !!t && t.length <= ANNOUNCE_MAX && !t.includes("\n") && t.endsWith(":");
};

/** Version DOM, pour le contenu affiché d'un paragraphe de l'éditeur. */
export const isAnnounceElement = (content: Element) => isAnnounceText(content.textContent ?? "");

/** Ce qu'une annonce garde avec elle. */
export const ANNOUNCED = new Set(["codeBlock", "table", "bulletListItem", "numberedListItem", "checkListItem"]);

/** Bloc de code d'au plus autant de lignes : jamais coupé entre deux pages. */
export const SMALL_CODE = 8;
/** Lignes gardées au moins de chaque côté de la coupure d'un bloc de code plus long. */
export const CODE_LINES = 3;

/** Nombre de lignes d'un code (sans les sauts de ligne de la fin). */
export const codeLines = (code: string) => code.replace(/\n+$/, "").split("\n").length;
