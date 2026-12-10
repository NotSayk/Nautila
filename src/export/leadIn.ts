/**
 * Intertitres écrits en paragraphe : une ligne courte, entièrement en gras (« **Architecture** »).
 * Comme un titre, ils restent avec ce qui les suit en bas d'une page, à l'export (html.ts) comme sur
 * les feuilles (Sheet.tsx).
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
