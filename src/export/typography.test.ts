import { describe, expect, it } from "vitest";
import { frenchHtml, frenchSpaces, hyphenateText, hyphenateWord, isFrench, typesetHtml } from "./typography";

const NBSP = "\u00a0";
const NNBSP = "\u202f";

describe("typographie française", () => {
  it("rend insécables les espaces de la ponctuation haute et des guillemets", () => {
    expect(frenchSpaces("Note : la suite")).toBe(`Note${NBSP}: la suite`);
    expect(frenchSpaces("Vraiment ? Oui ! Enfin ; voilà")).toBe(`Vraiment${NNBSP}? Oui${NNBSP}! Enfin${NNBSP}; voilà`);
    expect(frenchSpaces("Il a dit « oui » hier")).toBe(`Il a dit «${NNBSP}oui${NNBSP}» hier`);
    // En fin de texte, ponctuation doublée, espaces multiples ou déjà insécables.
    expect(frenchSpaces("Exemple :")).toBe(`Exemple${NBSP}:`);
    expect(frenchSpaces("Quoi ?!")).toBe(`Quoi${NNBSP}?!`);
    expect(frenchSpaces("Mot  :  suite")).toBe(`Mot${NBSP}:  suite`);
    expect(frenchSpaces(`Mot${NBSP}?`)).toBe(`Mot${NNBSP}?`);
  });

  it("laisse les heures, les nombres, les URL et ce qui n'est pas entouré d'espaces", () => {
    for (const text of [
      "Rendez-vous à 10:30 ou 14:05:59",
      "Rapport 3:2 et ratio 16:9",
      "Voir https://exemple.fr/page?a=1&b=2 ou www.exemple.fr/x;y",
      "Note: sans espace, a?b, «oui»",
      "mailto:moi@exemple.fr",
    ])
      expect(frenchSpaces(text)).toBe(text);
    // Ponctuation après une URL : l'espace qui la précède est remplacée, l'URL reste entière.
    expect(frenchSpaces("Voir https://exemple.fr/a?b=1 ?")).toBe(`Voir https://exemple.fr/a?b=1${NNBSP}?`);
    // « : » suivi d'un mot collé (C++ ::, a :b) : rien.
    expect(frenchSpaces("std ::vector et a :b")).toBe("std ::vector et a :b");
  });

  it("ne touche jamais au code, en ligne ou en bloc, ni aux formules", () => {
    const html =
      '<p>Lancez <code>php spark migrate : ok ?</code> : puis</p><pre class="code"><code>a = b ? c : d;\nx = « y »;</code></pre>' +
      "<p><math><mi>a</mi><mo> :</mo></math> fin !</p>";
    expect(frenchHtml(html)).toBe(
      `<p>Lancez <code>php spark migrate : ok ?</code>${NBSP}: puis</p><pre class="code"><code>a = b ? c : d;\nx = « y »;</code></pre>` +
        `<p><math><mi>a</mi><mo> :</mo></math> fin${NNBSP}!</p>`,
    );
  });

  it("traverse les balises en ligne, pas les blocs", () => {
    expect(frenchHtml("<p><strong>Important </strong>: lire</p>")).toBe(
      `<p><strong>Important</strong>${NBSP}: lire</p>`,
    );
    expect(frenchHtml("<p>« <em>Titre</em> »</p>")).toBe(`<p>«${NNBSP}<em>Titre</em>${NNBSP}»</p>`);
    expect(frenchHtml("<p>«</p><p> suite</p>")).toBe("<p>«</p><p> suite</p>");
    expect(frenchHtml('<p><a href="https://exemple.fr/?q=1">lien</a> ?</p>')).toBe(
      `<p><a href="https://exemple.fr/?q=1">lien</a>${NNBSP}?</p>`,
    );
    // Titres, cellules, légendes : le même traitement.
    expect(frenchHtml("<h2>Partie 1 : contexte</h2><td>Oui ?</td><figcaption>Figure 1 : schéma</figcaption>")).toBe(
      `<h2>Partie 1${NBSP}: contexte</h2><td>Oui${NNBSP}?</td><figcaption>Figure 1${NBSP}: schéma</figcaption>`,
    );
    // Texte échappé : entités intactes.
    expect(frenchHtml("<p>a &amp; b ; c &lt; d &quot;oui ?&quot;</p>")).toBe(
      `<p>a &amp; b${NNBSP}; c &lt; d &quot;oui${NNBSP}?&quot;</p>`,
    );
  });

  it("ne s'applique qu'au français", () => {
    expect(isFrench("fr")).toBe(true);
    expect(isFrench("fr-CA")).toBe(true);
    expect(isFrench("en")).toBe(false);
    expect(isFrench("frisian")).toBe(false);
    expect(isFrench(undefined)).toBe(false);
  });

  it("coupe les mots selon les motifs du français, trois lettres au moins de chaque côté", () => {
    const show = (w: string) => hyphenateWord(w).replace(/\u00ad/g, "-");
    expect(show("développement")).toBe("déve-lop-pe-ment");
    expect(show("caractéristiques")).toBe("carac-té-ris-tiques");
    expect(show("anticonstitutionnellement")).toBe("anti-cons-ti-tu-tion-nel-le-ment");
    // Trop court pour trois lettres de chaque côté.
    expect(show("état")).toBe("état");
    expect(show("migrer")).toBe("migrer");
    for (const w of ["développement", "caractéristiques", "UtilisateurController", "l'application"]) {
      for (const [i, piece] of hyphenateWord(w).split("\u00ad").entries()) {
        const before = hyphenateWord(w)
          .split("\u00ad")
          .slice(0, i + 1)
          .join("");
        if (i < hyphenateWord(w).split("\u00ad").length - 1) {
          expect(before.replace(/[^\p{L}]/gu, "").length).toBeGreaterThanOrEqual(3);
          expect(w.slice(before.length).replace(/[^\p{L}]/gu, "").length).toBeGreaterThanOrEqual(3);
        }
        expect(piece.length).toBeGreaterThan(0);
      }
    }
    // Noms composés à la manière du code : longs, coupés entre leurs mots seulement, sans trait d'union.
    expect(hyphenateWord("UtilisateurAuthentificationController")).toBe(
      "Utilisateur<wbr>Authentification<wbr>Controller",
    );
    expect(hyphenateWord("PasswordResetService")).toBe("Password<wbr>Reset<wbr>Service");
    expect(hyphenateWord("CodeIgniter")).toBe("CodeIgniter");
    expect(hyphenateWord("getId")).toBe("getId");
    expect(hyphenateWord("HTTPREQUEST")).toBe("HTTPREQUEST");
    expect(hyphenateWord("Développement")).toBe("Déve\u00adlop\u00adpe\u00adment");
    // URL et entités : intactes.
    expect(hyphenateText("voir https://exemple.fr/developpement &laquo;")).toBe(
      "voir https://exemple.fr/developpement &laquo;",
    );
  });

  it("ne coupe les mots que dans le texte courant", () => {
    const html =
      "<p>Le développement continue.</p><li>caractéristiques</li><blockquote><p>développement</p></blockquote>" +
      "<h2>Développement</h2><table><tr><td>développement</td></tr></table><figcaption>Développement</figcaption>" +
      '<p>Lancez <code>développement</code></p><p class="lead">Développement :</p><nav class="toc"><a>Développement</a></nav>';
    const out = typesetHtml(html, { hyphenate: true }).replace(/\u00ad/g, "-");
    expect(out).toBe(
      "<p>Le déve-lop-pe-ment conti-nue.</p><li>carac-té-ris-tiques</li><blockquote><p>déve-lop-pe-ment</p></blockquote>" +
        "<h2>Développement</h2><table><tr><td>développement</td></tr></table><figcaption>Développement</figcaption>" +
        '<p>Lan-cez <code>développement</code></p><p class="lead">Développement :</p><nav class="toc"><a>Développement</a></nav>',
    );
    // Sans rien à faire : le HTML est rendu tel quel.
    expect(typesetHtml(html, {})).toBe(html);
  });
});
