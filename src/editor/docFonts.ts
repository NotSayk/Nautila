/**
 * Polices des documents (style du document, voir docStyle.ts) : fichiers woff2 livrés avec
 * l'application, pour que l'écran, le PDF et le rendu du serveur (outil render_page) utilisent
 * exactement les mêmes caractères, quel que soit l'ordinateur. Jeu « latin » (français compris),
 * en normal, italique, gras et gras italique.
 */
import arimo400 from "@fontsource/arimo/files/arimo-latin-400-normal.woff2?url";
import arimo400i from "@fontsource/arimo/files/arimo-latin-400-italic.woff2?url";
import arimo700 from "@fontsource/arimo/files/arimo-latin-700-normal.woff2?url";
import arimo700i from "@fontsource/arimo/files/arimo-latin-700-italic.woff2?url";
import garamond400 from "@fontsource/eb-garamond/files/eb-garamond-latin-400-normal.woff2?url";
import garamond400i from "@fontsource/eb-garamond/files/eb-garamond-latin-400-italic.woff2?url";
import garamond700 from "@fontsource/eb-garamond/files/eb-garamond-latin-700-normal.woff2?url";
import garamond700i from "@fontsource/eb-garamond/files/eb-garamond-latin-700-italic.woff2?url";
import inter400 from "@fontsource/inter/files/inter-latin-400-normal.woff2?url";
import inter400i from "@fontsource/inter/files/inter-latin-400-italic.woff2?url";
import inter700 from "@fontsource/inter/files/inter-latin-700-normal.woff2?url";
import inter700i from "@fontsource/inter/files/inter-latin-700-italic.woff2?url";
import mono400 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2?url";
import mono400i from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-italic.woff2?url";
import mono700 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2?url";
import mono700i from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-italic.woff2?url";
import lora400 from "@fontsource/lora/files/lora-latin-400-normal.woff2?url";
import lora400i from "@fontsource/lora/files/lora-latin-400-italic.woff2?url";
import lora700 from "@fontsource/lora/files/lora-latin-700-normal.woff2?url";
import lora700i from "@fontsource/lora/files/lora-latin-700-italic.woff2?url";
import sans400 from "@fontsource/source-sans-3/files/source-sans-3-latin-400-normal.woff2?url";
import sans400i from "@fontsource/source-sans-3/files/source-sans-3-latin-400-italic.woff2?url";
import sans700 from "@fontsource/source-sans-3/files/source-sans-3-latin-700-normal.woff2?url";
import sans700i from "@fontsource/source-sans-3/files/source-sans-3-latin-700-italic.woff2?url";
import serif400 from "@fontsource/source-serif-4/files/source-serif-4-latin-400-normal.woff2?url";
import serif400i from "@fontsource/source-serif-4/files/source-serif-4-latin-400-italic.woff2?url";
import serif700 from "@fontsource/source-serif-4/files/source-serif-4-latin-700-normal.woff2?url";
import serif700i from "@fontsource/source-serif-4/files/source-serif-4-latin-700-italic.woff2?url";
import tinos400 from "@fontsource/tinos/files/tinos-latin-400-normal.woff2?url";
import tinos400i from "@fontsource/tinos/files/tinos-latin-400-italic.woff2?url";
import tinos700 from "@fontsource/tinos/files/tinos-latin-700-normal.woff2?url";
import tinos700i from "@fontsource/tinos/files/tinos-latin-700-italic.woff2?url";

export type DocFontKind = "serif" | "sans-serif" | "monospace";
export type DocFont = {
  /** Nom affiché. */
  label: string;
  kind: DocFontKind;
  /** Nom de la famille déclarée par @font-face (préfixé : pas de confusion avec une police installée). */
  family: string;
  /** Pour la description donnée aux IA. */
  description: string;
  /** Fichiers : normal, italique, gras, gras italique. */
  files: [string, string, string, string];
};

export const DOC_FONTS = {
  tinos: {
    label: "Tinos",
    kind: "serif",
    family: "NT Tinos",
    description: "serif classique, mêmes dimensions que Times New Roman",
    files: [tinos400, tinos400i, tinos700, tinos700i],
  },
  "source-serif": {
    label: "Source Serif 4",
    kind: "serif",
    family: "NT Source Serif",
    description: "serif moderne et très lisible",
    files: [serif400, serif400i, serif700, serif700i],
  },
  garamond: {
    label: "EB Garamond",
    kind: "serif",
    family: "NT EB Garamond",
    description: "serif élégant de tradition française (Garamond)",
    files: [garamond400, garamond400i, garamond700, garamond700i],
  },
  lora: {
    label: "Lora",
    kind: "serif",
    family: "NT Lora",
    description: "serif doux, pour l'écran comme pour le papier",
    files: [lora400, lora400i, lora700, lora700i],
  },
  arimo: {
    label: "Arimo",
    kind: "sans-serif",
    family: "NT Arimo",
    description: "sans-serif neutre, mêmes dimensions qu'Arial",
    files: [arimo400, arimo400i, arimo700, arimo700i],
  },
  inter: {
    label: "Inter",
    kind: "sans-serif",
    family: "NT Inter",
    description: "sans-serif moderne",
    files: [inter400, inter400i, inter700, inter700i],
  },
  "source-sans": {
    label: "Source Sans 3",
    kind: "sans-serif",
    family: "NT Source Sans",
    description: "sans-serif humaniste, compact",
    files: [sans400, sans400i, sans700, sans700i],
  },
  "jetbrains-mono": {
    label: "JetBrains Mono",
    kind: "monospace",
    family: "NT JetBrains Mono",
    description: "chasse fixe, pour le code",
    files: [mono400, mono400i, mono700, mono700i],
  },
} satisfies Record<string, DocFont>;

export type DocFontKey = keyof typeof DOC_FONTS;
export const DOC_FONT_KEYS = Object.keys(DOC_FONTS) as DocFontKey[];
export const isDocFont = (v: unknown): v is DocFontKey =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(DOC_FONTS, v);

/** Pile CSS d'une police : la police embarquée, puis une police proche si le fichier manque. */
export function fontStack(key: DocFontKey): string {
  const f: DocFont = DOC_FONTS[key];
  const fallback =
    f.kind === "serif"
      ? '"Times New Roman", Georgia, serif'
      : f.kind === "monospace"
        ? 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace'
        : "Arial, Helvetica, sans-serif";
  return `"${f.family}", ${fallback}`;
}

const VARIANTS = [
  [400, "normal"],
  [400, "italic"],
  [700, "normal"],
  [700, "italic"],
] as const;

/** Déclarations @font-face des polices `keys` ; `src` donne l'adresse de chaque fichier. */
export function fontFaceCss(keys: Iterable<DocFontKey>, src: (url: string) => string = (u) => u): string {
  const out: string[] = [];
  for (const key of new Set(keys)) {
    const f: DocFont = DOC_FONTS[key];
    VARIANTS.forEach(([weight, style], i) =>
      out.push(
        `@font-face { font-family: "${f.family}"; src: url("${src(f.files[i])}") format("woff2"); font-weight: ${weight}; font-style: ${style}; font-display: block; }`,
      ),
    );
  }
  return out.join("\n");
}

/** Toutes les polices, déclarées une fois dans l'application (chaque fichier n'est chargé qu'à son premier usage). */
export function installDocFonts() {
  if (typeof document === "undefined" || document.getElementById("nt-doc-fonts")) return;
  const style = document.createElement("style");
  style.id = "nt-doc-fonts";
  style.textContent = fontFaceCss(DOC_FONT_KEYS, (u) => new URL(u, location.href).href);
  document.head.appendChild(style);
}

const embedded = new Map<string, Promise<string | null>>();

/** Fichier de police en adresse `data:` (document exporté autonome). */
function dataUrl(url: string): Promise<string | null> {
  let pending = embedded.get(url);
  if (!pending) {
    pending = fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((buf) => {
        let bin = "";
        const bytes = new Uint8Array(buf);
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return `data:font/woff2;base64,${btoa(bin)}`;
      })
      .catch(() => null);
    embedded.set(url, pending);
  }
  return pending;
}

/** @font-face des polices utilisées, fichiers intégrés : le PDF et le HTML exporté n'ont besoin de rien d'autre. */
export async function embeddedFontCss(keys: Iterable<DocFontKey>): Promise<string> {
  const list = [...new Set(keys)];
  const urls = new Map<string, string>();
  await Promise.all(
    list.flatMap((k) =>
      (DOC_FONTS[k] as DocFont).files.map(async (u) => {
        const data = await dataUrl(new URL(u, location.href).href);
        if (data) urls.set(u, data);
      }),
    ),
  );
  return fontFaceCss(list, (u) => urls.get(u) ?? new URL(u, location.href).href);
}
