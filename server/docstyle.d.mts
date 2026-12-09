// Types du module serveur server/docstyle.mjs, importé par les tests de l'application.
type Style = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export const DOC_THEMES: Record<"nautila" | "rapport-sobre" | "moderne", { label: string; description: string; style: Style }>;
export const DOC_FONTS: Record<string, string>;
export const STYLE_SCHEMA: Style;
export const MARKDOWN_EXTENSIONS: { name: string; syntax: string; effect: string }[];
export function mergeStyle(base: Style, patch: Style | null): Style;
export function styleProblems(patch: unknown): string[];
export function pageStyle(
  doc: import("yjs").Doc | null,
  pendingEdits?: { id: string; theme?: string | null; style?: Style | null }[],
): { theme: string; document: Style; effective: Style; pending?: string };
export function themeList(): { id: string; label: string; description: string }[];
