/**
 * Style de document côté serveur (outils MCP read_page, update_page, create_page) : thèmes, polices,
 * champs reconnus, vérification d'une modification et style effectif. L'application fait foi (voir
 * src/editor/docStyle.ts, qui nettoie à nouveau tout ce qu'elle applique) ; les thèmes et polices
 * sont recopiés ici, et un test (src/editor/docStyle.test.ts) vérifie que les deux restent égaux.
 */

export const DOC_THEMES = {
  nautila: { label: "Nautila", description: "le rendu habituel de l'application", style: {} },
  "rapport-sobre": {
    label: "Rapport sobre",
    description:
      "rapport universitaire : serif (Tinos, type Times) 12 pt, interligne 1,5, texte noir justifié, titres noirs, code sans fond, tableaux à filets fins, marges de 25 mm, numéro de page en pied",
    style: {
      fonts: { body: "tinos", headings: "tinos", code: "jetbrains-mono" },
      fontSize: 12,
      lineHeight: 1.5,
      paragraphSpacing: 6,
      textColor: "#000000",
      accentColor: "#000000",
      headings: {
        h1: { size: 16, bold: true },
        h2: { size: 14, bold: true },
        h3: { size: 12, bold: true },
        h4: { size: 12, bold: false, italic: true },
      },
      align: "justify",
      inlineCode: "plain",
      codeBlock: "bordered",
      codeHighlight: false,
      table: { borders: "horizontal", header: "bold", stripes: false, borderColor: "#000000" },
      footer: { left: "", center: "{page}", right: "" },
      bandSize: 10,
      bandColor: "#000000",
      margins: { top: 25, right: 25, bottom: 25, left: 25 },
    },
  },
  moderne: {
    label: "Moderne",
    description:
      "sans-serif (Inter) 10,5 pt, un seul accent bleu pour les titres et les liens, code sur fond léger, tableaux zébrés, numéro de page à droite",
    style: {
      fonts: { body: "inter", headings: "inter", code: "jetbrains-mono" },
      fontSize: 10.5,
      lineHeight: 1.55,
      paragraphSpacing: 4,
      textColor: "#1f2328",
      accentColor: "#2563eb",
      headings: {
        h1: { size: 20, bold: true },
        h2: { size: 15, bold: true },
        h3: { size: 12.5, bold: true, color: "#1f2328" },
        h4: { size: 11, bold: true, color: "#57606a" },
      },
      align: "left",
      inlineCode: "subtle",
      codeBlock: "subtle",
      table: { borders: "horizontal", header: "shaded", stripes: true, borderColor: "#d0d7de" },
      footer: { left: "{titre}", center: "", right: "{page} / {pages}" },
      bandSize: 8.5,
      bandColor: "#57606a",
      margins: { top: 20, right: 20, bottom: 20, left: 20 },
    },
  },
};

/** Polices intégrées aux PDF (clé → description). */
export const DOC_FONTS = {
  tinos: "serif classique, mêmes dimensions que Times New Roman",
  "source-serif": "serif moderne et très lisible",
  garamond: "serif élégant de tradition française (Garamond)",
  lora: "serif doux, pour l'écran comme pour le papier",
  arimo: "sans-serif neutre, mêmes dimensions qu'Arial",
  inter: "sans-serif moderne",
  "source-sans": "sans-serif humaniste, compact",
  "jetbrains-mono": "chasse fixe, pour le code",
};

const HEX = { type: "string", pattern: "^#[0-9a-fA-F]{6}$" };
const FONT = { type: "string", enum: Object.keys(DOC_FONTS) };
const BAND = {
  type: "object",
  description:
    "Textes à gauche, au centre, à droite. Variables : {page}, {pages} (nombre de pages numérotées), {titre}, {date}, {chemin}",
  properties: { left: { type: "string" }, center: { type: "string" }, right: { type: "string" } },
};
const HEADING = {
  type: "object",
  properties: {
    color: HEX,
    size: { type: "number", description: "points (6 à 48)" },
    bold: { type: "boolean" },
    italic: { type: "boolean" },
    uppercase: { type: "boolean" },
    align: { type: "string", enum: ["left", "center", "right"] },
  },
};
const H1 = {
  ...HEADING,
  properties: {
    ...HEADING.properties,
    pageBreakBefore: {
      type: "string",
      enum: ["always", "auto", "never"],
      description:
        'Nouvelle page avant chaque titre de niveau 1 : "always" toujours ; "auto" seulement si la page en cours est remplie à plus de 60 % environ (sinon le titre suit le texte, avec un espace au-dessus) ; "never" (par défaut) jamais. Une page de garde ou un sommaire déjà suivis d\'un saut de page ne donnent pas de page blanche en plus.',
    },
  },
};
const MARGINS = {
  type: "object",
  description: "Marges des feuilles en mm (0 à 80), les quatre côtés",
  properties: {
    top: { type: "number" },
    right: { type: "number" },
    bottom: { type: "number" },
    left: { type: "number" },
  },
  required: ["top", "right", "bottom", "left"],
};

/** Schéma JSON du paramètre `style` (modification partielle : null retire une valeur). */
export const STYLE_SCHEMA = {
  type: "object",
  description:
    "Modification partielle du style du document, fusionnée avec l'actuel (objets fusionnés clé par clé ; null rend la valeur du thème). Gardé avec la page, hors du texte.",
  properties: {
    fonts: {
      type: "object",
      description: "Polices intégrées au PDF",
      properties: { body: FONT, headings: FONT, code: FONT },
    },
    fontSize: { type: "number", description: "Taille du texte en points (6 à 24)" },
    lineHeight: { type: "number", description: "Interligne, multiple de la taille (0,8 à 3)" },
    paragraphSpacing: { type: "number", description: "Espace après chaque paragraphe, en points" },
    textColor: { ...HEX, description: "Couleur du texte (#rrggbb)" },
    accentColor: { ...HEX, description: "Couleur d'accent unique : titres sans couleur propre, liens, filets" },
    headings: {
      type: "object",
      description: "Titres de niveau 1 à 4 (h1…h4) ; h1.pageBreakBefore : nouvelle page avant les titres de niveau 1",
      properties: { h1: H1, h2: HEADING, h3: HEADING, h4: HEADING },
    },
    align: { type: "string", enum: ["left", "justify"], description: "Alignement du texte courant" },
    lang: {
      type: "string",
      pattern: "^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$",
      description:
        "Langue du document (par défaut celle de l'interface). En français, au rendu (sans changer le texte) : espace insécable avant « : », espace fine insécable avant « ; ! ? » et à l'intérieur des guillemets « », hors code, URL et heures (10:30) ; dans le texte, les titres, les tableaux, les légendes, l'en-tête et le pied",
    },
    hyphenate: {
      type: "boolean",
      description:
        "Coupure des mots en fin de ligne dans le texte courant (paragraphes, listes, citations ; jamais les titres, les tableaux ni le code), selon la langue du document, trois lettres au moins de chaque côté. Par défaut : oui quand le texte est justifié (align \"justify\")",
    },
    inlineCode: {
      type: "string",
      enum: ["default", "plain", "subtle"],
      description: "Code en ligne : plain = police à chasse fixe seule, sans fond",
    },
    codeBlock: {
      type: "string",
      enum: ["default", "plain", "subtle", "bordered"],
      description: "Blocs de code : plain = sans fond ni cadre, subtle = fond léger, bordered = cadre fin sans fond",
    },
    codeHighlight: { type: "boolean", description: "Coloration syntaxique des blocs de code" },
    table: {
      type: "object",
      properties: {
        borders: { type: "string", enum: ["default", "all", "horizontal", "outer", "none"] },
        header: { type: "string", enum: ["default", "bold", "shaded", "plain"] },
        stripes: { type: "boolean", description: "Une ligne sur deux teintée" },
        borderColor: HEX,
        width: {
          type: "string",
          enum: ["auto", "full"],
          description:
            '"auto" (par défaut) : largeur du contenu ; "full" : toute la largeur du texte. Un tableau précédé de <!-- tableau: largeur … --> garde sa propre largeur',
        },
      },
    },
    toc: {
      type: "object",
      description: "Sommaire",
      properties: {
        depth: {
          type: "integer",
          description:
            "Niveaux de titre retenus par défaut : 1 à depth (1 à 6 ; absent : tous). Un sommaire qui choisit ses niveaux (<!-- sommaire: niveaux 1-2 -->) garde les siens",
        },
      },
    },
    header: { ...BAND, description: `En-tête. ${BAND.description}` },
    footer: { ...BAND, description: `Pied de page. ${BAND.description}` },
    bandsOnCover: { type: "boolean", description: "En-tête et pied aussi sur les pages de garde (non par défaut)" },
    bandSize: { type: "number", description: "Taille de l'en-tête et du pied, en points" },
    bandColor: HEX,
    margins: MARGINS,
    firstPageNumber: {
      type: "integer",
      description: "Numéro de la première page numérotée (les pages de garde du début ne sont jamais numérotées)",
    },
  },
};

/** Syntaxe des extensions Markdown de mise en page (texte lu par les IA). */
export const MARKDOWN_EXTENSIONS = [
  {
    name: "page de garde",
    syntax:
      "<!-- page de garde\ntitre: …\nsous-titre: …\nauteurs: …\nétablissement: …\ndate: …\nlogo: https://… (facultatif)\nmention: … (facultatif)\n-->",
    effect:
      "Page centrée, seule sur sa feuille, sans numéro ni en-tête/pied (au début : non comptée). Clés aussi en anglais (title, subtitle, authors, institution, date, logo, note).",
  },
  {
    name: "sommaire",
    syntax: '<!-- sommaire -->  ou  <!-- sommaire: niveaux 1-2, titre "Table des matières" -->',
    effect:
      'Sommaire des titres, avec numéros de page à l\'impression (aussi [sommaire], [toc]). Options, séparées par des virgules : niveaux 1-2 (ou profondeur 3 : niveaux 1 à 3 ; par défaut style.toc.depth, sinon tous) ; titre "…" : titre rendu au-dessus dans le style des titres de niveau 1, absent du sommaire lui-même. En anglais : <!-- toc: levels 1-2, depth 3, title "Contents" -->',
  },
  {
    name: "hors sommaire",
    syntax: "<!-- hors sommaire -->\n## Titre",
    effect: "Le titre qui suit immédiatement n'apparaît pas dans le sommaire (aussi <!-- no toc -->)",
  },
  { name: "table des figures", syntax: "<!-- table des figures -->", effect: "Liste des images légendées" },
  {
    name: "saut de page",
    syntax: "<!-- saut de page -->",
    effect: "La suite commence sur une nouvelle feuille (aussi \\newpage)",
  },
  {
    name: "alignement",
    syntax: "<!-- align: centre -->  (bloc suivant)  ou  <!-- align: droite --> … <!-- /align -->",
    effect: "Aligne le bloc suivant, ou tous les blocs jusqu'au repère de fin : gauche, centre, droite, justifié",
  },
  { name: "espace vertical", syntax: "<!-- espace: 2cm -->", effect: "Blanc vertical (mm, cm, pt, px, in)" },
  {
    name: "image",
    syntax: "<!-- image: largeur 60%, centre -->\n![Légende de la figure](https://…)",
    effect:
      "Largeur (%, mm ou px) et alignement de l'image suivante ; le texte entre crochets devient la légende. Options : ajuster 70% (fit 70%) : si l'image ne tient pas dans la place restante de la page, elle est réduite, jusqu'à 70 % de la largeur du texte au plus petit, pour y tenir ; sinon elle passe à la page suivante (ajuster seul : 50 %). flottante (floating) : si elle ne tient pas, les paragraphes et listes qui la suivent remplissent d'abord le bas de la page et l'image vient juste après (jamais au-delà d'un titre, d'un tableau ou d'une autre image). Ex. <!-- image: largeur 100%, centre, ajuster 70%, flottante -->",
  },
  {
    name: "tableau",
    syntax: "<!-- tableau: largeur 100%, colonnes 50% 15% 35% -->\n| A | B | C |\n| --- | --- | --- |",
    effect:
      "Juste avant un tableau : sa largeur (% de la largeur du texte) et la part de chaque colonne (en %, ramenées à 100 ; colonnes seules : largeur 100%). En anglais : <!-- table: width 100%, columns 50% 15% 35% -->. read_page renvoie ce commentaire : garde-le en modifiant le tableau",
  },
  {
    name: "section",
    syntax: "<!-- nouvelle section : paysage, 2 colonnes -->",
    effect: "Nouvelle feuille avec sa propre orientation (portrait/paysage) et ses colonnes (1 ou 2)",
  },
];

const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : null);

/** Fusion profonde ; null retire la valeur. */
export function mergeStyle(base, patch) {
  const out = structuredClone(obj(base) ?? {});
  const merge = (target, src) => {
    for (const [k, v] of Object.entries(src)) {
      if (v === null) delete target[k];
      else if (obj(v)) {
        if (!obj(target[k])) target[k] = {};
        merge(target[k], v);
      } else target[k] = v;
    }
  };
  if (obj(patch)) merge(out, patch);
  return out;
}

/** Problèmes d'une modification de style (champs inconnus, valeurs du mauvais type) ; liste vide si elle est bonne. */
/**
 * Style reçu d'un client MCP qui n'envoie pas les valeurs sous leur type : objet écrit en texte JSON,
 * nombre ou booléen écrit en texte. Ramené au type attendu quand il est sans ambiguïté ; le reste est
 * laissé tel quel (et refusé par styleProblems).
 */
export function coerceStyle(value, schema = STYLE_SCHEMA) {
  if (value === null || value === undefined) return value;
  if (schema.type === "object") {
    let v = value;
    if (typeof v === "string" && /^\s*\{/.test(v)) {
      try {
        v = JSON.parse(v);
      } catch {
        return value;
      }
    }
    if (!obj(v)) return v;
    return Object.fromEntries(
      Object.entries(v).map(([k, sub]) => [k, schema.properties?.[k] ? coerceStyle(sub, schema.properties[k]) : sub]),
    );
  }
  if ((schema.type === "number" || schema.type === "integer") && typeof value === "string" && value.trim() !== "") {
    const n = Number(value.trim().replace(",", "."));
    return Number.isFinite(n) ? n : value;
  }
  if (schema.type === "boolean" && (value === "true" || value === "false")) return value === "true";
  return value;
}

export function styleProblems(patch) {
  const problems = [];
  const check = (value, schema, path) => {
    if (value === null) return;
    if (schema.enum && !schema.enum.includes(value)) {
      problems.push(`${path} : valeur inconnue ${JSON.stringify(value)} (possibles : ${schema.enum.join(", ")})`);
      return;
    }
    if (schema.type === "object") {
      if (!obj(value)) return void problems.push(`${path} : un objet est attendu`);
      for (const [k, v] of Object.entries(value)) {
        const sub = schema.properties?.[k];
        if (!sub) problems.push(`${path ? `${path}.` : ""}${k} : champ inconnu`);
        else check(v, sub, path ? `${path}.${k}` : k);
      }
      if (schema.required && !schema.required.every((k) => typeof value[k] === "number"))
        problems.push(`${path} : ${schema.required.join(", ")} sont tous attendus`);
    } else if (schema.type === "number" || schema.type === "integer") {
      if (typeof value !== "number" || !Number.isFinite(value)) problems.push(`${path} : un nombre est attendu`);
      else if (schema.type === "integer" && !Number.isInteger(value)) problems.push(`${path} : un entier est attendu`);
    } else if (schema.type === "boolean") {
      if (typeof value !== "boolean") problems.push(`${path} : true ou false est attendu`);
    } else if (schema.type === "string") {
      if (typeof value !== "string") problems.push(`${path} : un texte est attendu`);
      else if (schema.pattern && !new RegExp(schema.pattern).test(value))
        problems.push(`${path} : ${path === "lang" ? "étiquette de langue attendue (fr, en, fr-CA…)" : "couleur #rrggbb attendue"}`);
    }
  };
  check(patch, STYLE_SCHEMA, "");
  return problems.map((p) => p.replace(/^ : /, "style : "));
}

/**
 * Style d'une page : ce que son document porte (`docstyle`, réglages de feuille), avec les
 * modifications en attente, et le style effectif (thème + valeurs propres).
 */
export function pageStyle(doc, pendingEdits = []) {
  let own = doc ? structuredClone(doc.getMap("docstyle").toJSON()) : {};
  const sheet = doc ? doc.getMap("sheet").toJSON() : {};
  let margins = obj(sheet.margins) ? sheet.margins : null;
  let first =
    Number.isInteger(Number(sheet.firstNumber)) && sheet.firstNumber !== undefined ? Number(sheet.firstNumber) : 1;
  let pending = false;
  for (const edit of pendingEdits) {
    if (edit.theme === undefined && edit.style === undefined) continue;
    pending = true;
    const theme = edit.theme === undefined ? own.theme : (edit.theme ?? undefined);
    const patch = obj(edit.style) ? { ...edit.style } : null;
    let next = edit.style === null ? {} : { ...own };
    delete next.theme;
    if (patch) {
      if ("firstPageNumber" in patch) {
        first = patch.firstPageNumber === null ? 1 : Number(patch.firstPageNumber);
        delete patch.firstPageNumber;
      }
      if ("margins" in patch) {
        margins = patch.margins;
        delete patch.margins;
      }
      next = mergeStyle(next, patch);
    }
    own = { ...next, ...(theme ? { theme } : {}) };
  }
  const { theme = "nautila", ...values } = own;
  const effective = mergeStyle(DOC_THEMES[theme]?.style ?? {}, values);
  if (margins) effective.margins = margins;
  return {
    theme,
    document: values,
    effective: { ...effective, firstPageNumber: first },
    ...(pending ? { pending: "modifications en attente, appliquées à l'ouverture de la page dans l'application" } : {}),
  };
}

/** Description courte des thèmes (read_page). */
export const themeList = () =>
  Object.entries(DOC_THEMES).map(([id, t]) => ({ id, label: t.label, description: t.description }));
