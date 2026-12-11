/**
 * Mise en forme d'une page exportée (HTML, impression, PDF), commune à l'application et au rendu
 * du serveur (outil render_page, voir src/render) : réglages d'impression effectifs, style de texte
 * de l'utilisateur, style du document, polices intégrées, en-têtes et pieds, pages de garde.
 */
import { bandCss, EXPORT_SELECTORS, styleBands, styleCss, type StyleConfig } from "../data/styles";
import type { PageLayout } from "../data/pages";
import { embeddedFontCss } from "../editor/docFonts";
import {
  docBandCss,
  docStyleBands,
  docStyleCss,
  docStyleFonts,
  isDefaultDocStyle,
  resolveDocStyle,
  type DocStyle,
} from "../editor/docStyle";
import type { SheetSettings } from "../editor/sheetSettings";
import { printCss, type BandContext, type PrintSettings } from "./printSettings";
import { frenchSpaces, isFrench } from "./typography";

export type PageLook = {
  /** Style de texte de l'utilisateur appliqué à la page (null : aucun). */
  textStyle: StyleConfig | null;
  /** Style du document. */
  docStyle: DocStyle;
  /** Réglages de feuille (document en feuilles A4), sinon null. */
  sheet: SheetSettings | null;
  layout: PageLayout | null;
};

type Loose = { type: string; content?: unknown; children?: unknown[] };

const isBlank = (b: Loose) =>
  b.type === "pageBreak" ||
  (b.type === "paragraph" && (!Array.isArray(b.content) || b.content.length === 0) && !b.children?.length);

/** Pages de garde au tout début du document (avant le premier contenu). */
export function leadingCovers(blocks: Loose[]): number {
  let n = 0;
  for (const b of blocks) {
    if (b.type === "coverPage") n++;
    else if (!isBlank(b)) break;
  }
  return n;
}

/**
 * Réglages d'impression d'une page : ceux choisis, avec l'en-tête et le pied du style (celui du
 * document d'abord), et pour une feuille A4 son format, ses marges, sa page de garde et son titre.
 */
export function pagePrintSettings(chosen: PrintSettings, look: PageLook): PrintSettings {
  const resolved = resolveDocStyle(look.docStyle);
  const bands =
    docStyleBands(look.docStyle) ?? ((chosen.applyStyle ?? true) ? styleBands(look.textStyle ?? undefined) : null);
  const out: PrintSettings = { ...chosen, ...(bands ?? {}) };
  if (!look.sheet || !look.layout) return out;
  return {
    ...out,
    format: "A4",
    orientation: look.layout === "a4-landscape" ? "landscape" : "portrait",
    margins: look.sheet.margins ?? resolved.margins ?? chosen.margins,
    bandsOnFirstPage: !look.sheet.cover && chosen.bandsOnFirstPage,
    showTitle: look.sheet.showTitle,
    showIcon: look.sheet.showTitle,
    showTags: look.sheet.showTitle && chosen.showTags,
  };
}

/** Marges des feuilles affichées : celles du document, de son thème, sinon de l'impression. */
export function sheetMargins(look: PageLook, print: PrintSettings) {
  return look.sheet?.margins ?? resolveDocStyle(look.docStyle).margins ?? print.margins;
}

/** Taille du texte des feuilles et du PDF, en points. */
export function sheetFontSize(look: PageLook, print: PrintSettings, small: boolean) {
  return resolveDocStyle(look.docStyle).fontSize ?? print.fontSize ?? (small ? 10 : 11.5);
}

/**
 * Feuille de style ajoutée au document exporté : polices du style du document (intégrées), style de
 * texte de l'utilisateur, style du document, puis la mise en page de l'impression.
 */
export async function pageExportCss(
  print: PrintSettings | undefined,
  look: PageLook,
  ctx: BandContext,
  numbering: { firstNumber: number; coverPages: number; lastPage?: number; lang?: string },
): Promise<string> {
  const useStyle = !!look.textStyle && (print?.applyStyle ?? true);
  const resolved = resolveDocStyle(look.docStyle);
  const fonts = docStyleFonts(resolved);
  const own = !isDefaultDocStyle(look.docStyle);
  return [
    fonts.length ? await embeddedFontCss(fonts) : "",
    useStyle ? styleCss(look.textStyle!, "html", EXPORT_SELECTORS, true) : "",
    own ? docStyleCss(look.docStyle, "export", "html body") : "",
    print
      ? printCss(
          print,
          ctx,
          numbering.firstNumber,
          [useStyle ? bandCss(look.textStyle!) : "", own ? docBandCss(look.docStyle) : ""].filter(Boolean).join(" "),
          {
            coverPages: numbering.coverPages,
            bandsOnCover: resolved.bandsOnCover,
            lastPage: numbering.lastPage,
            // En-tête et pied : même typographie que le texte (espaces insécables du français).
            typeset: isFrench(numbering.lang) ? frenchSpaces : undefined,
          },
        )
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}
