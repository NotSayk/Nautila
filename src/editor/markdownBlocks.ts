/* eslint-disable @typescript-eslint/no-explicit-any */
import type * as Y from "yjs";
import { PAGE_LINK } from "../data/importer";
import { docContentWidth } from "./docStyle";
import { blocksWithExtensions } from "./mdExtensions";
import { languageId, type NautilaEditor } from "./schema";

/**
 * Met un contenu importé aux normes de l'éditeur : les langages de code inconnus deviennent
 * du texte brut (le colorateur refuse les autres), et les liens vers une page importée
 * deviennent des mentions de page.
 */
export function knownLanguages<T extends { type: string; props?: any; content?: any; children?: T[] }>(
  blocks: T[],
): T[] {
  return blocks.map((b) => ({
    ...b,
    props: b.type === "codeBlock" ? { ...b.props, language: languageId(b.props?.language ?? "") } : b.props,
    content: Array.isArray(b.content)
      ? b.content.map((item: any) =>
          item?.type === "link" && typeof item.href === "string" && item.href.startsWith(PAGE_LINK)
            ? { type: "pageLink", props: { pageId: item.href.slice(PAGE_LINK.length) } }
            : item,
        )
      : b.content,
    children: b.children ? knownLanguages(b.children) : b.children,
  }));
}

/**
 * Blocs d'un texte Markdown, extensions de mise en page comprises (sauts de page, page de garde,
 * alignements, espaces, sommaire : voir mdExtensions.ts). `doc` donne la largeur du texte des
 * feuilles, pour les images en pourcentage.
 */
export function markdownBlocks(editor: NautilaEditor, markdown: string, doc?: Y.Doc) {
  const parsed = blocksWithExtensions(
    markdown,
    (part) => editor.tryParseMarkdownToBlocks(part) as never,
    doc ? docContentWidth(doc) : undefined,
  );
  return knownLanguages(parsed as never) as never;
}
