/**
 * Réglages de mise en page montrés dans l'éditeur : niveaux d'un sommaire, titre hors sommaire,
 * largeur d'un tableau et de ses colonnes, largeur en %, « ajuster » et « flottante » d'une image
 * (voir mdExtensions.ts). Une étiquette discrète en haut à droite du bloc (attribut data-nt-setting,
 * voir index.css) : ce n'est qu'une décoration, rien n'est écrit dans la page ni dans l'historique,
 * et la mise en page des feuilles ne bouge pas (étiquette hors du flux).
 */
import { createExtension } from "@blocknote/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { translate, type Lang } from "../i18n";
import { settingLabel, type SettingWords } from "./mdExtensions";

const LABELLED = new Set(["toc", "heading", "table", "image"]);

/** Largeurs des colonnes (px) d'un tableau, lues sur sa première ligne ; undefined s'il en manque. */
function columnWidths(table: PMNode): number[] | undefined {
  const row = table.firstChild;
  if (!row) return undefined;
  const widths: number[] = [];
  let missing = false;
  row.forEach((cell) => {
    const w = (cell.attrs.colwidth as number[] | null) ?? null;
    const span = Number(cell.attrs.colspan) || 1;
    for (let i = 0; i < span; i++) {
      const v = w?.[i];
      if (typeof v === "number" && v > 0) widths.push(v);
      else missing = true;
    }
  });
  return missing ? undefined : widths;
}

function decorations(doc: PMNode, words: SettingWords): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!LABELLED.has(node.type.name)) return true;
    const label = settingLabel(
      node.type.name,
      node.attrs as Record<string, unknown>,
      words,
      node.type.name === "table" ? columnWidths(node) : undefined,
    );
    if (label) decos.push(Decoration.node(pos, pos + node.nodeSize, { "data-nt-setting": label }));
    return false;
  });
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty;
}

export function layoutSettings(lang: Lang) {
  const words: SettingWords = {
    levels: translate(lang, "layoutLevels"),
    tableWidth: translate(lang, "layoutTableWidth"),
    columns: translate(lang, "layoutColumns"),
    imageWidth: translate(lang, "layoutImageWidth"),
    fit: translate(lang, "layoutFit"),
    defer: translate(lang, "layoutDefer"),
    noToc: translate(lang, "layoutNoToc"),
  };
  const key = new PluginKey<DecorationSet>("layoutSettings");
  return createExtension({
    key: "layoutSettings",
    prosemirrorPlugins: [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, state) => decorations(state.doc, words),
          apply: (tr, set) => (tr.docChanged ? decorations(tr.doc, words) : set),
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ],
  });
}
