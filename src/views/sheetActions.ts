import { TextSelection } from "@tiptap/pm/state";
import type { NautilaEditor } from "../editor/schema";

/**
 * Actions sur une feuille A4 entière. Une feuille est la liste des blocs de premier niveau qui y
 * commencent (la suite d'un bloc coupé reste au bloc). Les modifications passent par l'éditeur :
 * Ctrl+Z les annule comme une frappe.
 */

type Item = { type: string; id?: string; children?: Item[] };
const isBreak = (b: Item | undefined) => b?.type === "pageBreak";
const isSection = (b: Item | undefined) => b?.type === "sectionBreak";

/** Copie d'un bloc sans ses identifiants (sinon deux blocs auraient le même). */
export function withoutIds<T extends Item>(block: T): T {
  const { id: _id, children, ...rest } = block;
  void _id;
  return { ...rest, children: (children ?? []).map(withoutIds) } as unknown as T;
}

/**
 * Remet les feuilles bout à bout : chacune se termine par un saut de page (sauf la dernière, et
 * celles qu'un changement de section termine déjà), pour que l'ordre choisi soit celui de l'impression.
 */
export function joinSheets<T extends Item>(sheets: T[][], makeBreak: () => T): T[] {
  const parts = sheets
    .map((s) => {
      const copy = [...s];
      while (isBreak(copy[copy.length - 1])) copy.pop();
      return copy;
    })
    .filter((s) => s.length > 0);
  const out: T[] = [];
  parts.forEach((s, k) => {
    out.push(...s);
    if (k < parts.length - 1 && !isSection(s[s.length - 1])) out.push(makeBreak());
  });
  return out;
}

/** Déplace la feuille `from` à la place `to` (indices de feuilles). */
export function moveSheetOrder<T extends Item>(sheets: T[][], from: number, to: number, makeBreak: () => T): T[] {
  const order = [...sheets];
  const [moved] = order.splice(from, 1);
  order.splice(Math.max(0, Math.min(order.length, to)), 0, moved);
  return joinSheets(order, makeBreak);
}

const blocksOf = (editor: NautilaEditor, ids: string[]) =>
  ids.map((id) => editor.getBlock(id)).filter((b): b is NonNullable<typeof b> => !!b);

/** Dernier bloc d'une feuille, ou de la précédente qui en a (feuille faite de la suite d'un bloc). */
function lastBlockUpTo(sheets: string[][], k: number) {
  for (let j = k; j >= 0; j--) if (sheets[j].length) return sheets[j][sheets[j].length - 1];
  return null;
}

function hasFollowing(editor: NautilaEditor, id: string) {
  const doc = editor.document;
  return doc.findIndex((b) => b.id === id) < doc.length - 1;
}

export function deleteSheet(editor: NautilaEditor, sheets: string[][], k: number) {
  const ids = sheets[k];
  if (!ids.length) return;
  const doc = editor.document;
  editor.transact(() => {
    if (ids.length >= doc.length) {
      editor.replaceBlocks(doc, [{ type: "paragraph" }]);
      return;
    }
    const remove = [...ids];
    // Dernière feuille : le saut qui y menait ne sert plus.
    const lastIndex = doc.findIndex((b) => b.id === ids[ids.length - 1]);
    const firstIndex = doc.findIndex((b) => b.id === ids[0]);
    if (lastIndex === doc.length - 1 && isBreak(doc[firstIndex - 1])) remove.push(doc[firstIndex - 1].id);
    editor.removeBlocks(remove);
  });
}

/** Feuille vierge après la feuille `k` ; le curseur y est placé. */
export function insertBlankSheet(editor: NautilaEditor, sheets: string[][], k: number) {
  const last = lastBlockUpTo(sheets, k);
  if (!last) return;
  const lastBlock = editor.getBlock(last);
  const blocks = [
    ...(isBreak(lastBlock) ? [] : [{ type: "pageBreak" as const }]),
    { type: "paragraph" as const },
    ...(hasFollowing(editor, last) ? [{ type: "pageBreak" as const }] : []),
  ];
  const inserted = editor.insertBlocks(blocks, last, "after");
  const paragraph = inserted.find((b) => b.type === "paragraph");
  if (paragraph) {
    editor.setTextCursorPosition(paragraph, "start");
    editor.focus();
  }
}

export function duplicateSheet(editor: NautilaEditor, sheets: string[][], k: number) {
  const ids = sheets[k];
  if (!ids.length) return;
  const copies = blocksOf(editor, ids).map((b) => withoutIds(b as Item));
  while (isBreak(copies[copies.length - 1])) copies.pop();
  if (!copies.length) return;
  const last = ids[ids.length - 1];
  const blocks = [
    ...(isBreak(editor.getBlock(last)) ? [] : [{ type: "pageBreak" }]),
    ...copies,
    ...(hasFollowing(editor, last) ? [{ type: "pageBreak" }] : []),
  ];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  editor.insertBlocks(blocks as any, last, "after");
}

export function moveSheet(editor: NautilaEditor, sheets: string[][], from: number, to: number) {
  if (from === to) return;
  const all = sheets.map((ids) => blocksOf(editor, ids) as unknown as Item[]);
  const next = moveSheetOrder(all, from, to, () => ({ type: "pageBreak" }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  editor.replaceBlocks(editor.document, next as any);
}

/**
 * Tourne une seule feuille (paysage ↔ portrait) : un saut de section la précède, avec l'autre
 * orientation, et un autre la suit pour revenir à la section d'avant. Un saut de page à ces endroits
 * devient le saut de section ; un saut de section déjà là est modifié plutôt que doublé.
 */
export function rotateSheet(
  editor: NautilaEditor,
  sheets: string[][],
  k: number,
  /** Orientation actuelle de la feuille, et celle de la page (des feuilles sans saut de section). */
  landscape: boolean,
  baseLandscape: boolean,
) {
  const ids = sheets[k];
  if (!ids?.length) return;
  const doc = editor.document;
  const first = doc.findIndex((b) => b.id === ids[0]);
  const last = doc.findIndex((b) => b.id === ids[ids.length - 1]);
  if (first < 0 || last < 0) return;
  // Saut de section qui ouvre déjà la feuille, s'il y en a un.
  const open = isSection(doc[first]) ? first : isSection(doc[first - 1]) ? first - 1 : -1;
  // Section d'avant : celle du dernier saut de section qui précède.
  let before = { orientation: "", columns: 1 };
  for (let i = 0; i < (open >= 0 ? open : first); i++)
    if (isSection(doc[i])) {
      const p = doc[i].props as { orientation?: string; columns?: number };
      before = { orientation: p.orientation ?? "", columns: Number(p.columns) === 2 ? 2 : 1 };
    }
  const turned = { orientation: landscape ? "portrait" : "landscape", columns: before.columns };
  const same = (b: (typeof doc)[number] | undefined, s: typeof before) => {
    const p = (b?.props ?? {}) as { orientation?: string; columns?: number };
    return isSection(b) && (p.orientation ?? "") === s.orientation && (Number(p.columns) === 2 ? 2 : 1) === s.columns;
  };
  // Fin de la feuille : un saut final (posé en bas de la feuille) ou le début de la suivante.
  const tail = isBreak(doc[last]) ? doc[last] : null;
  const closing = isSection(doc[last]) && last !== open ? doc[last] : isSection(doc[last + 1]) ? doc[last + 1] : null;
  const more = last < doc.length - 1;
  editor.transact(() => {
    const was = before.orientation ? before.orientation === "landscape" : baseLandscape;
    if (open >= 0 && was !== landscape) {
      // Feuille déjà tournée, remise comme les autres : les sauts de section redeviennent des sauts de page.
      if (closing && same(closing, before)) editor.replaceBlocks([closing], [{ type: "pageBreak" }] as never);
      if (open > 0) editor.replaceBlocks([doc[open]], [{ type: "pageBreak" }] as never);
      else editor.removeBlocks([doc[open]]);
      return;
    }
    if (open >= 0) editor.updateBlock(doc[open], { props: turned } as never);
    else if (isBreak(doc[first - 1])) editor.replaceBlocks([doc[first - 1]], [{ type: "sectionBreak", props: turned }] as never);
    else editor.insertBlocks([{ type: "sectionBreak", props: turned }] as never, doc[first], "before");
    if (!more || closing) return;
    if (tail) editor.replaceBlocks([tail], [{ type: "sectionBreak", props: before }] as never);
    else editor.insertBlocks([{ type: "sectionBreak", props: before }] as never, doc[last], "after");
  });
}

/** Position d'un bloc (par identifiant) dans le document ProseMirror. */
function blockRange(editor: NautilaEditor, id: string): [number, number] | null {
  let found: [number, number] | null = null;
  editor.prosemirrorState.doc.descendants((node, pos) => {
    if (found) return false;
    if (node.attrs?.id === id && node.type.name === "blockContainer") {
      found = [pos, pos + node.nodeSize];
      return false;
    }
    return true;
  });
  return found;
}

/** Sélectionne tout le texte de la feuille. */
export function selectSheet(editor: NautilaEditor, sheets: string[][], k: number) {
  const ids = sheets[k];
  if (!ids.length) return;
  const start = blockRange(editor, ids[0]);
  const end = blockRange(editor, ids[ids.length - 1]);
  const view = editor.prosemirrorView;
  if (!start || !end || !view) return;
  const doc = view.state.doc;
  view.dispatch(view.state.tr.setSelection(TextSelection.between(doc.resolve(start[0] + 1), doc.resolve(end[1] - 1))));
  view.focus();
}

/** Place le curseur au début de la feuille. */
export function focusSheet(editor: NautilaEditor, sheets: string[][], k: number) {
  const id = sheets[k]?.[0];
  const block = id && editor.getBlock(id);
  if (!block) return;
  try {
    editor.setTextCursorPosition(block, "start");
    editor.focus();
  } catch {
    /* bloc sans texte */
  }
}
