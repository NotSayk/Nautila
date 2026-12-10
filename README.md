# Nautila

Un espace de notes **hors connexion, gratuit et open source**, pensé pour les étudiants.
Tes notes restent sur ton appareil : pas de compte, pas de télémétrie.

## Ce qui existe aujourd'hui

**Éditeur**
- Blocs : titres, listes, cases à cocher, citations, tableaux, images, fichiers, blocs repliables.
- Tableaux : `/tableau` ouvre une grille pour choisir le nombre de lignes et de colonnes ; tirer le
  bord du bas d'une ligne (ou le « + » sous le tableau) agrandit la ligne, un double-clic sur ce bord
  lui rend sa hauteur ; un clic sur le « + » ajoute une ligne. Les hauteurs suivent dans le PDF.
- Encadrés, sommaire automatique, table des figures (`/table des figures` : images légendées, numérotées
  comme sous l'image), colonnes, code avec coloration syntaxique.
- Formules LaTeX en bloc et dans le texte, croquis à main levée, enregistrement audio.
- PDF lisible dans la page, avec surlignage (un clic pour retirer, Ctrl+Z pour annuler) et citation des extraits dans la note.
- Commandes `/`, raccourcis Markdown, couleurs, glisser-déposer des blocs.
- Code coloré dans 81 langages. Bouton « copier » en haut à droite des blocs de code, citations et encadrés.
- Images : rotation, rognage, image à gauche ou à droite avec le texte autour ; « Ajouter les légendes »
  (menu « … ») légende toutes les images, numérotées « Figure 1 : … » par le style.
- Dessin par-dessus le texte (crayon en haut de la page) : stylo, surligneur, flèches, formes
  (trait droit, rectangle, ellipse, triangle ; Maj pour une forme régulière), gomme. Chaque trait suit le bloc
  près duquel il a été tracé ; il est synchronisé et repris dans l'export HTML et PDF. La barre de dessin se
  déplace par sa poignée (double-clic pour la remettre en bas).
- Police et taille d'un morceau de texte choisies dans la barre de mise en forme (menus « Police » et
  « Taille », à côté du type de bloc), reprises dans l'export.
- Blocs synchronisés, citations BibTeX et bibliographie, équations numérotées.

**Pages**
- Semestres, matières et pages imbriqués ; favoris, fil d'Ariane, sous-pages.
- Icône, couverture, police et largeur par page, verrouillage, compteur de mots. L'icône peut être un emoji
  ou une icône dessinée dans la couleur de son choix ; un clic sur l'icône (dans la page ou dans l'arbre)
  la change.
- Deux sortes de pages (bouton « + ») : la page libre, et la feuille A4 (portrait ou paysage) affichée
  page par page comme à l'impression, avec marges, en-tête, pied de page et numéros de page ; feuilles
  les unes sous les autres ou deux côte à côte. Le PDF porte le titre de la page comme nom de fichier.
- Feuilles A4 :
  - saut de page avec Ctrl+Entrée ou `/saut de page` ; un titre n'est jamais laissé seul en bas d'une
    feuille, et « nouvelle page avant chaque Titre 1 » est respecté à l'écran comme dans le PDF ;
  - un long paragraphe, un bloc de code ou un tableau est coupé entre deux feuilles (deux lignes au
    moins de chaque côté) ;
  - sections : une page paysage au milieu d'un document en portrait (ou l'inverse), texte en deux
    colonnes sur la même feuille (`/section`) ;
  - notes de bas de page (`/note`), affichées en bas de leur feuille, en fin de document dans le PDF ;
  - barre d'outils : « Page 3 / 7 », Pg préc. / Pg suiv. pour changer de feuille, Ctrl+G pour aller à une
    page, zoom (Ctrl +, Ctrl −, ajusté à la largeur, page entière), règles pour tirer les marges ;
  - actions sur une feuille : insérer une feuille vierge, dupliquer, sélectionner le contenu, supprimer
    (Ctrl+Z ou « Annuler » pour revenir), mettre cette seule feuille en paysage (ou en portrait) ;
    panneau des miniatures pour réordonner les feuilles en les
    glissant ;
  - réglages propres à la page (menu « … ») : titre et icône sur la première feuille (masqués par
    défaut, ils restent au-dessus des feuilles), page de garde sans en-tête ni pied, premier numéro de
    page, marges tirées avec les règles ;
  - le sommaire et la table des figures donnent le numéro de la feuille de chaque titre et de chaque
    image, précédé de pointillés, à l'écran comme dans le PDF.
- Styles de texte enregistrés : couleur, police (dont Helvetica Neue et Verdana), taille, gras, italique,
  souligné, majuscules et fond pour le titre, les titres 1 à 3, les paragraphes, les citations, le
  sommaire (avec ou sans pointillés et numéros de page), les légendes des images (alignées à gauche, au
  centre ou à droite) et le texte de l'en-tête et du pied de page ; titres numérotés (1., I., A., a., i., à la suite ou imbriqués : I.1.), fond de page (ligné,
  quadrillé, Seyès, pointillé), légendes numérotées, en-tête et pied de page. Un style par défaut pour
  toutes les pages, ou un style au choix par page. Un style s'exporte en fichier `.nautila-styles.json` (bouton
  « Exporter », ou « Exporter tous les styles ») que d'autres importent dans leur fenêtre des styles.
- Renommer, dupliquer, déplacer et réordonner par glisser-déposer ; barre latérale redimensionnable à la souris.
- Touche Suppr sur la page sélectionnée dans l'arbre pour la mettre à la corbeille, Ctrl+Z pour la rétablir.
- Liens entre pages (`@`) et rétroliens, recherche plein texte (`Ctrl K`).
- Modèles fournis et modèles personnalisés, historique des versions, corbeille.
- Étiquettes (`#étiquette` dans la recherche), commentaires sur un bloc, sélection de plusieurs pages.

**Bases de données**
- Une page peut devenir une base dont chaque ligne est une page.
- Propriétés : texte, nombre, sélection simple ou multiple, date, case à cocher, lien, formule, relation.
- Formules sur nombres, textes et dates : `if`, `round`, `concat`, `days`, `today`, comparaisons.
- Vues tableau, kanban, calendrier, liste, galerie et chronologie, avec filtres, tri et regroupement.
- Une base peut être intégrée dans une page.
- Colonnes redimensionnables, réordonnables et masquables par vue ; calculs en pied de colonne ; tris
  multiples, filtres ET/OU, dates relatives ; groupes repliables ; import et export CSV.
- Types supplémentaires : date avec heure ou plage, URL, e-mail, téléphone, dates de création et de
  modification, format des nombres, cumul à travers une relation, fichier joint, relation bidirectionnelle.

**Études**
- Flashcards à répétition espacée (FSRS), rangées en paquets par page : créées dans les notes (`/flashcard`)
  ou directement dans Révisions, une par une ou en collant une liste (tableur, « question ; réponse »).
- Quiz à choix multiples créés et modifiés dans Révisions (ou par le connecteur MCP).
- Modes d'étude : cartes, QCM, écriture, association ; quiz à choix multiples.
- Devoirs et examens avec rappels, emploi du temps.
- Emploi du temps semaine par semaine, comme un agenda : import d'un fichier iCal (.ics) exporté d'ADE,
  HyperPlanning, Celcat ou d'un agenda, avec les vacances, les cours annulés, la salle, l'enseignant et le
  type de séance. Réimporter le fichier met le calendrier à jour ; les cours du jour sont sur l'accueil.
- Minuteur Pomodoro (avec choix de la matière), tableau de bord du jour.
- Cartes à trous : `{{c1::réponse}}` ou `{{c1::réponse::indice}}`, une révision par numéro de trou.
  Formules `$…$` et `$$…$$` rendues dans les cartes et les quiz. Import et export au format texte d'Anki.
- Statistiques : série de jours et record, carte des révisions sur 26 semaines, réussite globale et par
  paquet, prévision sur 14 jours, temps d'étude par matière ; objectif du jour réglable sur l'accueil.
- Examens : compte à rebours sur l'accueil, plan de révision (charge quotidienne jusqu'à l'examen) et
  séance « Réviser pour cet examen ». Examen blanc chronométré tiré des cartes et des quiz, corrigé à la
  fin, sans effet sur la répétition espacée sauf option.
- Devoirs récurrents (jour, semaine, deux semaines, mois) ; note du jour (`Ctrl Alt J`), rangée dans « Journal ».

**Données**
- Tout est stocké sur l'appareil. Export Markdown, HTML autonome (images et formules intégrées) et PDF par page.
- Impression et PDF réglables : format (A3, A4, A5, Letter, Legal), orientation, marges, taille du texte,
  en-tête et pied de page à trois zones avec variables (`{titre}`, `{chemin}`, `{date}`, `{page}`, `{pages}`),
  titre, icône, couverture, étiquettes et fonds à inclure ou non, nouvelle page avant chaque Titre 1 ;
  le style de texte de la page s'applique aussi à l'export. Réglages synchronisés entre les appareils.
  Sous Firefox, qui n'imprime pas les en-têtes et pieds de page CSS, le document est découpé en pages
  par [Paged.js](https://pagedjs.org) avant l'impression.
- Import Markdown, Word (.docx), PDF (une page par document) et export Notion (.zip : pages, images, bases de données, relations
  entre bases, choix multiples et liens entre pages) ; sauvegarde et restauration complètes en JSON.
- Synchronisation entre appareils via un serveur auto-hébergé, avec comptes. Un appareil resté sur une ancienne
  version n'efface pas les réglages récents (icône colorée…) des autres, et retélécharge ce qui lui manquait
  une fois mis à jour.
- Version web : numéro de version dans les paramètres, et invitation à recharger l'onglet quand une nouvelle
  version est en ligne.
- Partage en direct : plusieurs comptes modifient la même page, avec curseurs nommés. Le propriétaire
  choisit qui peut modifier, qui ne fait que lire, et peut retirer un participant. Une page partagée se
  met à jour même fermée (au lancement, à la reconnexion), et ses images et fichiers sont visibles de tous.
  Son format (feuilles A4 portrait ou paysage, page libre) voyage avec elle.
- Onglets : plusieurs pages ouvertes côte à côte, rouvertes au lancement.
- Lien public en lecture seule, consultable sans compte.
- Connecteur MCP : Claude ou Codex lisent les notes, créent flashcards, quiz et fiches, et modifient les
  pages existantes, documents en feuilles A4 compris, jusqu'à leur mise en forme ; ils peuvent voir le
  PDF obtenu (outil `render_page`).
- Mise en forme du document (menu « … » de la page, « Mise en forme du document ») : thème (Nautila,
  Rapport sobre, Moderne), polices intégrées au PDF (Tinos, Source Serif, EB Garamond, Lora, Arimo,
  Inter, Source Sans, JetBrains Mono), taille, interligne, texte justifié, couleurs du texte, de l'accent
  et de chaque niveau de titre, style du code (dont « police à chasse fixe seule, sans fond ») et des
  tableaux (filets, première ligne, lignes zébrées), en-tête et pied de page propres au document. Le style
  est gardé dans le document (synchronisé, partagé, dans l'historique) ; une page qui n'en a pas garde
  exactement son rendu. Les feuilles à l'écran et le PDF sont tirés des mêmes réglages.
- Page de garde centrée, sans numéro (titre, sous-titre, auteurs, établissement, date, logo) et espace
  vertical réglable : menu `/` (« Page de garde », « Espace vertical »). Les pages de garde du début ne sont
  pas comptées : la page suivante porte le premier numéro choisi, et `{pages}` le nombre de pages numérotées.
- Interface en français et en anglais, thème clair et sombre.

## Pas encore fait

- Applications Android et iOS.
- Application de bureau : les installateurs sont construits automatiquement, mais ils ne sont pas
  signés et n'ont pas été essayés à la main sous Windows et macOS.
- Les rappels d'échéances ne se déclenchent que lorsque Nautila est ouvert.
- Import Notion : l'export de Notion ne contient que le résultat des formules, pas leur expression ;
  elles arrivent donc comme des valeurs fixes.

## Télécharger l'application de bureau

Les installateurs Windows (`.exe`, `.msi`), macOS (`.dmg`, Intel et Apple Silicon) et Linux (`.AppImage`,
`.deb`, `.rpm`) sont sur la page [Releases](https://github.com/NotSayk/Nautila/releases). Ils ne sont pas
signés : Windows demande « Informations complémentaires → Exécuter quand même », et macOS un clic droit
sur l'application puis « Ouvrir » la première fois.

Pour publier une nouvelle version : `npm run version:set -- X.Y.Z`, commit, puis pousse l'étiquette `vX.Y.Z`.
Le secret GitHub `TAURI_SIGNING_PRIVATE_KEY` doit exister, et le workflow échoue si l'étiquette ne
correspond pas aux versions des fichiers.

## Mises à jour

- **Navigateur** : la version web se met à jour toute seule. Le bouton « Télécharger l'application » de la
  barre latérale ouvre la page des versions.
- **Application de bureau** : Nautila cherche une mise à jour au lancement puis toutes les 6 heures et
  affiche une carte en bas de la barre latérale (« Mettre à jour » ou « Plus tard »). On peut aussi la
  chercher à la main : Paramètres, « Rechercher des mises à jour ». Les mises à jour sont vérifiées par une
  signature propre à Nautila, mais les installateurs restent non signés au sens de Windows et de macOS.
  Avec un `.deb` ou un `.rpm`, la mise à jour intégrée n'est pas disponible : télécharge la nouvelle
  version depuis la page des versions.

## Développement

```bash
npm install
npm run dev        # version web sur http://localhost:5173
npm test           # tests unitaires
npm run build      # version web de production dans dist/
```

Application de bureau (nécessite [Rust et les prérequis Tauri](https://tauri.app/start/prerequisites/)) :

```bash
npm run tauri dev
npm run tauri build
```

## Héberger Nautila (application web et synchronisation)

Un seul conteneur sert l'application web et l'API de synchronisation. Sur un serveur avec Docker et Caddy :

```bash
git clone https://github.com/NotSayk/Nautila && cd Nautila
# Choisis le code d'invitation dans deploy/docker-compose.yml, puis :
docker compose -f deploy/docker-compose.yml up -d --build
```

Ajoute ensuite à ton Caddyfile le contenu de `deploy/Caddyfile` avec ton domaine, et recharge Caddy.
HTTPS est obligatoire : sans lui, le navigateur refuse le stockage local persistant.

Chaque étudiant crée son compte depuis l'icône nuage de la barre latérale. Réglages du serveur :

| Variable | Rôle | Défaut |
|---|---|---|
| `REGISTRATION` | `open`, `invite` ou `closed` | `open`, ou `invite` si un code est défini |
| `INVITE_CODE` | Code demandé à l'inscription | aucun |
| `MAX_USER_MB` | Espace maximal par compte | 1024 |
| `DATA_FILE` | Base SQLite du serveur | `/data/nautila.db` |
| `TRUST_PROXY` | `1` si un relais (Caddy) est devant le serveur : l'adresse du visiteur est lue dans `X-Forwarded-For` | désactivé |
| `CORS_ORIGINS` | Origines autorisées à appeler l'API, séparées par des virgules | `*` |
| `TOKEN_TTL_DAYS` | Un jeton inutilisé expire après ce nombre de jours | 90 |
| `MAX_SHARES` / `MAX_SHARE_MB` | Pages partagées par compte, taille d'un document partagé | 200 / 64 |
| `LOGIN_MAX_PER_IP` / `LOGIN_MAX_PER_USER` | Échecs de connexion tolérés en 15 minutes | 30 / 10 |
| `PUBLIC_MAX_PER_MINUTE` / `MCP_MAX_PER_MINUTE` | Requêtes par minute sur les liens publics, appels MCP par compte | 600 / 240 |
| `TOMBSTONE_DAYS` | Oubli des anciennes suppressions (0 pour désactiver) | 365 |
| `CSP_CONNECT_SRC` | Origines supplémentaires auxquelles l'application web servie peut se connecter | son propre serveur |
| `MAX_OPEN_SHARES_MB` | Mémoire des pages partagées qu'un compte peut faire ouvrir | 256 |
| `SCRYPT_CONCURRENCY` | Calculs de mot de passe simultanés | 4 |
| `CHROMIUM_PATH` | Chromium utilisé par l'outil MCP `render_page` (l'image Docker l'installe) | celui de Playwright |
| `RENDER_CONCURRENCY` | Rendus `render_page` simultanés (les autres attendent) | 2 |
| `RENDER_WAIT_MS` | Attente d'un rendu avant de répondre « relance » (le rendu continue et sera renvoyé à la relance) | 45000 |
| `RENDER_MAX_MB` | Taille maximale d'un PDF ou des images renvoyés par `render_page` | 12 |

Sécurité :

- Un code d'invitation vide ou laissé à la valeur d'exemple (`change-moi`) ferme les inscriptions ; les
  comptes existants continuent de fonctionner. Derrière Caddy, définis `TRUST_PROXY=1`, sinon les limites
  par adresse visent Caddy, donc tout le monde à la fois.
- Les mots de passe trop faibles sont refusés à l'inscription. Depuis l'icône nuage, chacun peut changer
  son mot de passe et déconnecter ses autres appareils.
- Les fichiers d'une page publique ou partagée ne s'affichent en ligne que s'il s'agit d'images, d'audio,
  de vidéo ou de PDF ; les autres sont proposés au téléchargement. Les documents partagés comptent dans
  l'espace du propriétaire.
- Un lien d'invitation peut être régénéré (« Régénérer le lien ») : l'ancien ne permet plus de rejoindre
  la page, les participants gardent leur accès. Rejoindre une page demande une confirmation. Les clients
  0.2.5 ne savent pas rejoindre par un lien régénéré.
- Une page partagée ne sert que les fichiers mis par leur propriétaire. Les fichiers ajoutés par d'autres
  participants avant la version 0.3.0 réapparaissent à leur prochaine modification de la page.
- « Déconnecter les autres appareils » révoque aussi les jetons du connecteur IA et ferme les flux ouverts.
- Le serveur demande Node 22.13 ou plus récent (l'image Docker fournie convient).

Fonctionnement : chaque appareil garde toutes ses données et travaille hors connexion ; les
modifications partent dès que le serveur est joignable. Le contenu des pages est fusionné (Yjs),
donc deux appareils peuvent modifier la même page. Pour le reste (titres, devoirs, notes…), la
modification la plus récente l'emporte, d'après l'horloge des appareils.
Le serveur stocke les notes en clair : il n'y a pas de chiffrement de bout en bout.
Pour sauvegarder le serveur, copie le volume `nautila-data`.

## Partage en direct et connecteur IA

Les deux passent par le serveur de synchronisation, donc demandent un compte.

- **Partager une page** : bouton « Partager » en haut de la page, puis envoie le lien. Toute personne
  connectée au même serveur qui possède le lien peut rejoindre la page. Dans la même boîte, le
  propriétaire règle ce que permet le lien (modifier ou lire seulement) et le droit de chaque participant.
- **Connecteur MCP** : icône nuage, « Créer un jeton d'accès ». L'application affiche les réglages à
  copier pour Claude Code, Codex et claude.ai. Le jeton donne accès à tout le compte ; il est distinct
  du jeton de synchronisation et se révoque depuis la même boîte.

Outils exposés : `search_notes`, `list_pages`, `read_page`, `create_flashcards`, `create_quiz`,
`create_page`, `update_page`, `edit_page`, `render_page`, `list_tasks`, `list_files`, `get_file`.

- `read_page` rend la page en Markdown (titres, listes, tableaux, gras, liens). Pour un document en
  feuilles A4, il donne aussi le format, les marges et les sauts de page (`<!-- saut de page -->`).
  Il renvoie aussi le style du document (`style.document` : ce que la page règle, `style.effective` :
  le résultat avec le thème), la liste des thèmes et des polices, et la syntaxe des extensions Markdown.
- Les images du texte de `read_page` ont une référence stable : `![Légende](nautila-file:<id>)` pour un
  fichier joint (les images intégrées au document deviennent des fichiers joints), l'adresse pour une
  image du web. Renvoyer ce texte à `update_page` ne change rien à la page ; une référence inconnue est
  refusée sans rien modifier.
- `read_page` renvoie une `version`. `update_page` et `edit_page` acceptent `base_version` : si la page a
  changé depuis, la modification est refusée (conflit) avec la version actuelle, à relire.
- `edit_page` corrige des passages : `edits` est une liste de `{ old_text, new_text }`, chaque
  `old_text` devant apparaître exactement une fois. Tout ou rien : une modification impossible est
  signalée (laquelle et pourquoi) et rien n'est enregistré. Seuls les blocs touchés sont remplacés ; les
  autres gardent leurs images, largeurs, dessins et identifiants. Une version d'historique par appel.
- `list_files` donne pour chaque fichier sa référence, sa date d'ajout et les pages qui l'utilisent
  (titre, légende) ; avec `page_id`, seulement ceux de cette page.
- `create_page` et `update_page` acceptent `layout` : `a4`, `a4-landscape` (et `free` pour
  `update_page`).
- `update_page` remplace le contenu d'une page (`mode: "replace"`) ou y ajoute du texte (`"append"`),
  et change son titre ou son format. Le serveur ne réécrit pas le document lui-même : la modification
  attend la prochaine ouverture de la page dans l'application (elle s'applique tout de suite si la page
  est ouverte), et la version d'avant reste dans l'historique de la page. Refusée sur une page
  verrouillée, une base de données, ou une page partagée en lecture seule.
- `create_page` et `update_page` acceptent `theme` (`nautila`, `rapport-sobre`, `moderne`) et `style`,
  une modification partielle fusionnée avec le style actuel (`null` rend la valeur du thème) :
  `fonts` (`body`, `headings`, `code`), `fontSize`, `lineHeight`, `paragraphSpacing`, `textColor`,
  `accentColor`, `headings` (`h1`…`h4` : `color`, `size`, `bold`, `italic`, `uppercase`, `align`),
  `align` (`left`, `justify`), `inlineCode`, `codeBlock`, `codeHighlight`, `table` (`borders`, `header`,
  `stripes`, `borderColor`), `header` et `footer` (`left`, `center`, `right`, avec `{page}`, `{pages}`,
  `{titre}`, `{date}`, `{chemin}`), `bandsOnCover`, `bandSize`, `bandColor`, `margins` (mm),
  `firstPageNumber`. Un champ inconnu ou une valeur invalide est refusé avec un message précis.
- Extensions Markdown de mise en page, en commentaires HTML (ignorés par les autres outils) :

  | Syntaxe | Effet |
  |---|---|
  | `<!-- page de garde` ⏎ `titre: …` ⏎ `sous-titre: …` ⏎ `auteurs: …` ⏎ `établissement: …` ⏎ `date: …` ⏎ `logo: https://…` ⏎ `-->` | Page de garde centrée, sans numéro (clés aussi en anglais) |
  | `<!-- sommaire -->` (ou `[sommaire]`, `[toc]`) | Sommaire, numéros de page compris à l'impression |
  | `<!-- table des figures -->` | Liste des images légendées |
  | `<!-- saut de page -->` (ou `\newpage`) | Nouvelle feuille |
  | `<!-- align: centre -->` (bloc suivant) ou `<!-- align: droite -->` … `<!-- /align -->` | Alignement : gauche, centre, droite, justifié |
  | `<!-- espace: 2cm -->` | Espace vertical (mm, cm, pt, px) |
  | `<!-- image: largeur 60%, centre -->` puis `![Légende](url)` | Largeur, alignement et légende de l'image |
  | `<!-- nouvelle section : paysage, 2 colonnes -->` | Section avec sa propre orientation et ses colonnes |

- `render_page` renvoie la page telle qu'elle s'imprime, modifications en attente comprises : le PDF
  (`format: "pdf"`), ou une image PNG par page (`format: "png"`, `pages: "1-3"`, `scale`). Le serveur
  ouvre `render.html` (application construite, `STATIC_DIR`) dans Chromium sans écran : même code et
  mêmes polices que l'export PDF de l'application, en deux passages pour les numéros du sommaire. La page
  rendue ne charge rien hors de l'application et des fichiers du compte (les images d'autres sites
  n'apparaissent pas), et le document imprimé est rendu sans JavaScript. Sans Chromium (installer
  `playwright-core`, présent dans les dépendances facultatives, et donner `CHROMIUM_PATH`), l'outil
  répond « Rendu indisponible ».

  Exemple d'agent : `update_page` avec `theme: "rapport-sobre"`, `style: {"footer": {"center": "page {page} / {pages}"}}`
  et un Markdown commençant par une page de garde puis `<!-- sommaire -->`, puis `render_page`.

## Raccourcis

`Ctrl K` rechercher ou changer de page · `Ctrl Alt N` nouvelle page · `Ctrl \` barre latérale ·
`Ctrl Maj L` thème · `Ctrl P` imprimer ou PDF (fenêtre de Nautila) · `Ctrl /` liste complète des raccourcis.

## Architecture

| Couche | Choix |
|---|---|
| Interface | React, TypeScript, Vite, Tailwind |
| Éditeur | BlockNote (ProseMirror), contenu stocké en Yjs |
| Données | SQLite : WASM + OPFS dans le navigateur, natif dans l'application de bureau |
| Recherche | SQLite FTS5 |
| Révisions | ts-fsrs |
| Bureau | Tauri 2 |

- `src/db/` : accès SQLite, avec une interface commune au navigateur et à Tauri.
- `src/data/` : pages, cartes, devoirs, sauvegarde.
- `src/editor/` : éditeur, blocs personnalisés, modèles.
- `src/views/` : écrans.
- `src/sync/` : synchronisation côté appareil.
- `server/` : serveur de synchronisation (Node, SQLite).
- `src-tauri/` : enveloppe de l'application de bureau.

## Licence

[AGPL-3.0-or-later](LICENSE).
