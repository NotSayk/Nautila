/**
 * Corrections du découpage en pages par Paged.js (0.4), utilisé pour imprimer sous Firefox (voir
 * print.ts). Elles sont branchées dans Paged.js, chargé dans le cadre d'impression, avant qu'il ne
 * découpe le document :
 *
 * - un élément qui a un attribut `style` (paragraphe centré, lien du sommaire, image à sa largeur…)
 *   n'est plus pris pour un élément masqué : Paged.js sautait ces éléments en reportant les sauts de
 *   page, d'où « SOMMAIRE » seul sur sa page, séparé du sommaire qui le suit ;
 * - les éléments masqués (titre de la page caché, par exemple) sont retirés : devant une page de
 *   garde, ils faisaient commencer le document par une page blanche ;
 * - un mot n'est jamais coupé entre deux pages : Paged.js coupait un mot coupé en fin de ligne
 *   (césure) à la lettre près, et le trait d'union disparaissait (« on mé » / « langerait ») ;
 * - deux lignes au moins de chaque côté d'un paragraphe coupé (trois pour un bloc de code), deux
 *   rangées au moins de chaque côté d'un tableau coupé, comme sur les feuilles à l'écran : Paged.js
 *   ignore orphans et widows ;
 * - un titre (et un intertitre en gras) reste avec ce qui le suit, même quand plusieurs titres se
 *   suivent : Paged.js n'en gardait qu'un ;
 * - un bloc qui ne doit pas être coupé (break-inside: avoid : rangée de tableau, encadré, image
 *   légendée…) passe entier sur la page suivante ;
 * - un tableau se coupe entre deux rangées (Firefox le faisait passer en entier sur la page
 *   suivante, en laissant un grand blanc), et sa suite reprend son en-tête.
 *
 * Une fois le document découpé, le sommaire et la table des figures reçoivent les numéros des pages
 * où tombent réellement les titres et les images (numberTocPages).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { CODE_LINES, codeLines } from "./leadIn";

/** Ce que Paged.js expose dans la fenêtre du cadre (window.Paged). */
type PagedModule = {
  Handler: new (...args: any[]) => any;
  registeredHandlers: { prototype: any }[];
  registerHandlers: (...handlers: unknown[]) => void;
};

/** Blocs de texte coupés entre deux lignes. */
const TEXT_BLOCKS = "p, li, pre, blockquote, figcaption, dd, dt, summary";

/** Début du mot qui contient le caractère `offset` (le mot passe en entier sur la page suivante). */
export function wordStartAt(text: string, offset: number) {
  let i = Math.min(offset, text.length);
  while (i > 0 && !/\s/.test(text[i - 1])) i--;
  return i;
}

/**
 * Le filtre des éléments masqués de Paged.js marque comme masqué tout élément qui a un attribut
 * `style` (sauf s'il y fixe display) : il ne retient plus que ceux masqués par `display: none`, par
 * une règle ou dans l'attribut. Faux si le filtre n'a pas été trouvé.
 */
function fixUndisplayedFilter(paged: PagedModule): boolean {
  let fixed = false;
  for (const handler of paged.registeredHandlers) {
    const proto = handler.prototype;
    if (typeof proto?.sortDisplayedSelectors !== "function" || typeof proto.removable !== "function") continue;
    proto.filter = function filter(this: any, content: ParentNode) {
      const { matches, selectors } = this.sortDisplayedSelectors(content, this.displayRules);
      matches.forEach((element: HTMLElement, i: number) => {
        const list = selectors[i];
        if (this.removable(element) && list[list.length - 1]?.value === "none") element.dataset.undisplayed = "undisplayed";
      });
      for (const element of content.querySelectorAll<HTMLElement>("[style]"))
        if (element.style.display === "none") element.dataset.undisplayed = "undisplayed";
    };
    fixed = true;
  }
  return fixed;
}

const isElement = (n: Node | null | undefined): n is HTMLElement => !!n && n.nodeType === 1;

/** Nœuds de texte non vides d'un élément, dans l'ordre. */
function textNodes(el: Element): Text[] {
  const out: Text[] = [];
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent?.trim()) out.push(n as Text);
  return out;
}

const view = (n: Node) => n.ownerDocument?.defaultView ?? window;
const style = (el: Element) => view(el).getComputedStyle(el);

/** Zone de texte de la page (Paged.js la donne à onOverflow). */
type Bounds = { top: number; bottom: number; left: number; right: number; width: number };

/**
 * Position d'un rectangle dans le flux de la page. Paged.js mesure le débordement avec des colonnes
 * CSS : ce qui ne tient pas dans la page passe dans les colonnes suivantes, à droite, et y recommence
 * en haut. La colonne compte donc avant la hauteur.
 */
function flowKey(rect: DOMRect, b: Bounds) {
  const column = rect.left >= b.right - 0.5 ? 1 + Math.floor((rect.left - b.right) / Math.max(1, b.width)) : 0;
  return column * 1e7 + rect.top;
}

/** Écart en dessous duquel deux morceaux de texte sont sur la même ligne. */
function lineTolerance(block: Element) {
  const lh = parseFloat(style(block).lineHeight);
  return Number.isFinite(lh) && lh > 0 ? lh / 2 : 8;
}

/** Position (dans le flux) de chaque ligne d'un bloc de texte. */
function lineKeys(block: Element, tolerance: number, b: Bounds): number[] {
  const keys: number[] = [];
  const range = block.ownerDocument.createRange();
  for (const t of textNodes(block)) {
    range.selectNodeContents(t);
    for (const r of range.getClientRects()) {
      if (r.width < 0.5 && r.height < 0.5) continue;
      const key = flowKey(r, b);
      if (!keys.some((k) => Math.abs(k - key) < tolerance)) keys.push(key);
    }
  }
  return keys.sort((x, y) => x - y);
}

/** Position (dans le flux) de la ligne du caractère `offset` d'un nœud de texte. */
function charKey(node: Text, offset: number, b: Bounds): number | null {
  if (offset >= node.length) return null;
  const range = node.ownerDocument.createRange();
  range.setStart(node, offset);
  range.setEnd(node, offset + 1);
  const rect = [...range.getClientRects()].find((r) => r.height > 0) ?? range.getBoundingClientRect();
  return rect.height > 0 ? flowKey(rect, b) : null;
}

/** Premier caractère de la ligne `key` d'un bloc (au début de son mot). */
function lineStart(block: Element, key: number, tolerance: number, b: Bounds): { node: Text; offset: number } | null {
  for (const node of textNodes(block)) {
    const last = charKey(node, node.length - 1, b);
    if (last === null || last < key - tolerance) continue;
    let lo = 0;
    let hi = node.length - 1;
    let found = node.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const k = charKey(node, mid, b);
      if (k !== null && k >= key - tolerance) {
        found = mid;
        hi = mid - 1;
      } else lo = mid + 1;
    }
    return { node, offset: wordStartAt(node.data, found) };
  }
  return null;
}

/**
 * Fait commencer `range` à un caractère d'un texte. Au tout début d'un texte, la coupure se fait
 * avant lui (et avant le gras, le code… qu'il commence) : coupé au début d'un nœud de texte, Paged.js
 * le laisse vide sur la page et y ajoute un trait d'union.
 */
function setStartAt(range: Range, node: Text, offset: number) {
  if (offset > 0) return range.setStart(node, offset);
  let n: Node = node;
  for (;;) {
    const parent = n.parentElement;
    if (!parent || n.previousSibling?.textContent || !style(parent).display.startsWith("inline")) break;
    n = parent;
  }
  range.setStartBefore(n);
}

/** Vrai si la page contient déjà quelque chose avant `el` (sinon, couper avant laisserait une page vide). */
function contentBefore(el: Node, root: Node): boolean {
  for (let n: Node | null = el; n && n !== root; n = n.parentNode) {
    for (let p = n.previousSibling; p; p = p.previousSibling) {
      if (isElement(p) && p.getBoundingClientRect().height > 0) return true;
      if (p.nodeType === 3 && p.textContent?.trim()) return true;
    }
  }
  return false;
}

/** Élément voisin qui occupe de la place (les dessins posés sur un bloc n'en prennent pas). */
function previousBox(el: Element): HTMLElement | null {
  for (let p = el.previousElementSibling; p; p = p.previousElementSibling)
    if (isElement(p) && p.getBoundingClientRect().height > 0) return p;
  return null;
}
function nextBox(el: Element): HTMLElement | null {
  for (let p = el.nextElementSibling; p; p = p.nextElementSibling)
    if (isElement(p) && p.getBoundingClientRect().height > 0) return p;
  return null;
}

/** À garder avec ce qui le suit : titre, intertitre en gras (break-after: avoid, noté par Paged.js). */
const keepsWithNext = (el: HTMLElement) => el.dataset.breakAfter === "avoid";

/**
 * Où couper pour faire passer `el` sur la page suivante : avant sa liste s'il en est le premier
 * élément, et avant le titre (ou les titres) qui le précèdent, à garder avec lui.
 */
function keptStart(el: Element, root: Element): Element {
  let target = el;
  for (;;) {
    const parent = target.parentElement;
    const prev = previousBox(target);
    if (!prev && parent && parent !== root && /^(UL|OL|BLOCKQUOTE)$/.test(parent.tagName)) target = parent;
    else if (prev && keepsWithNext(prev)) target = prev;
    else return target;
  }
}

/** Ancêtre (dans la page) qui ne doit pas être coupé. */
function unbreakableAncestor(node: Node, root: Element): HTMLElement | null {
  let found: HTMLElement | null = null;
  for (let el = isElement(node) ? node : node.parentElement; el && el !== root; el = el.parentElement)
    if (style(el).breakInside === "avoid") found = el;
  return found;
}

/** Tableau (son cadre .table, ou lui-même) qui suit `el` et les titres à garder avec lui. */
function tableAfter(el: HTMLElement): HTMLElement | null {
  let box: HTMLElement | null = el;
  while (box && keepsWithNext(box)) box = nextBox(box);
  if (!box) return null;
  if (box.tagName === "TABLE") return box;
  return box.classList.contains("table") && box.querySelector(":scope > table") ? box : null;
}

/** Largeurs d'un tableau et de ses colonnes, en pixels. */
type Widths = { table: number; columns: number[] };

/** Largeurs telles qu'affichées (null si une cellule s'étend sur plusieurs colonnes). */
function measureColumns(table: HTMLTableElement): Widths | null {
  const cells = table.rows[0] ? [...table.rows[0].cells] : [];
  if (!cells.length || cells.some((c) => c.colSpan !== 1)) return null;
  return { table: table.getBoundingClientRect().width, columns: cells.map((c) => c.getBoundingClientRect().width) };
}

/**
 * Donne à un tableau les largeurs mesurées : minimales pour chaque colonne (disposition automatique,
 * le texte qui y tenait y tient encore), le total étant celui du tableau entier.
 */
function setColumns(table: HTMLTableElement, widths: Widths) {
  if (table.querySelector(":scope > colgroup")) return;
  const group = table.ownerDocument.createElement("colgroup");
  group.dataset.repeated = "";
  for (const w of widths.columns) {
    const col = table.ownerDocument.createElement("col");
    col.style.width = `${w}px`;
    group.append(col);
  }
  table.style.width = `${widths.table}px`;
  table.prepend(group);
}

/** Corrections du découpage : à quel endroit couper la page, ou null pour laisser Paged.js décider. */
type Cut = Range | null;

/**
 * Module Paged.js des corrections. `paged` : window.Paged du cadre (la classe doit hériter de son
 * Handler, de la même fenêtre).
 */
export function pagedFixes(paged: PagedModule) {
  const filterFixed = fixUndisplayedFilter(paged);

  return class NautilaFixes extends paged.Handler {
    /** Largeurs des colonnes des tableaux coupés (sans largeurs choisies), par tableau. */
    columns = new Map<string, Widths>();

    /** Retire les éléments masqués (une fois le filtre corrigé, eux seuls restent marqués). */
    filter(content: ParentNode) {
      if (!filterFixed) return;
      for (const el of [...content.querySelectorAll("[data-undisplayed]")]) el.remove();
    }

    /** Élément du document source correspondant à un élément de la page. */
    source(el: HTMLElement): Element | null {
      const ref = el.dataset.ref;
      const source = (this as any).chunker?.source;
      if (!ref || typeof source?.querySelector !== "function") return null;
      try {
        return source.querySelector(`[data-ref="${CSS.escape(ref)}"]`);
      } catch {
        return null;
      }
    }

    /**
     * Suite d'un tableau coupé : Paged.js la recommence sans son en-tête (ni ses largeurs de
     * colonnes) ; ils sont repris avant que la page soit mesurée.
     */
    layout(rendered: HTMLElement) {
      for (const table of rendered.querySelectorAll<HTMLTableElement>("table[data-split-from]")) {
        const source = this.source(table) as HTMLTableElement | null;
        if (!source) continue;
        const copy = (el: Element) => {
          const clone = el.cloneNode(true) as HTMLElement;
          for (const node of [clone, ...clone.querySelectorAll<HTMLElement>("[data-ref]")]) node.removeAttribute("data-ref");
          clone.dataset.repeated = "";
          return clone;
        };
        const cols = source.querySelector(":scope > colgroup");
        if (cols && !table.querySelector(":scope > colgroup")) table.prepend(copy(cols));
        else if (!cols) {
          // Largeurs du tableau entier, notées à la coupure : les colonnes restent alignées.
          const widths = this.columns.get(table.dataset.ref ?? "");
          if (widths) setColumns(table, widths);
        }
        if (source.tHead && !table.tHead) {
          const at = table.querySelector(":scope > colgroup");
          table.insertBefore(copy(source.tHead), at ? at.nextSibling : table.firstChild);
        }
      }
    }

    onOverflow(overflow: Range | undefined, rendered: HTMLElement, bounds: Bounds | undefined) {
      if (!overflow || !bounds || !rendered.lastChild) return undefined;
      try {
        return new PageCut(this, overflow, rendered, bounds).adjust() ?? undefined;
      } catch {
        return undefined;
      }
    }
  };
}

/** Choix de la coupure d'une page, à partir de celle que propose Paged.js. */
class PageCut {
  constructor(
    private fixes: { source(el: HTMLElement): Element | null; columns: Map<string, Widths> },
    private overflow: Range,
    private rendered: HTMLElement,
    private bounds: Bounds,
  ) {}

  /** Coupure à partir d'un point (la fin reste celle de Paged.js : tout ce qui suit sur la page). */
  private from(set: (r: Range) => void): Range {
    const r = this.rendered.ownerDocument.createRange();
    set(r);
    r.setEndAfter(this.rendered.lastChild!);
    return r;
  }

  /** Coupe avant `el` (et ce qui doit rester avec lui), si la page garde quelque chose. */
  private before(el: Element): Cut {
    const target = keptStart(el, this.rendered);
    return contentBefore(target, this.rendered) ? this.from((r) => r.setStartBefore(target)) : null;
  }

  adjust(): Cut {
    const container = this.overflow.startContainer;
    const offset = this.overflow.startOffset;
    const start: Node | undefined = container.nodeType === 3 ? container : (container.childNodes[offset] ?? undefined);
    if (!start) return null;

    // Bloc à ne pas couper : il passe entier (une rangée de tableau suit les règles des rangées).
    const whole = unbreakableAncestor(start, this.rendered);
    if (whole && whole.tagName !== "TR") return this.splitTableAfter(whole) ?? this.before(whole);
    const row = whole ?? (isElement(start) && start.tagName === "TR" ? start : null);
    if (row) return this.rowBreak(row);

    if (container.nodeType === 3) return this.textBreak(container as Text, offset);
    if (!isElement(start)) return null;

    // Coupure avant un morceau de texte (gras, lien…) : c'est une coupure dans son paragraphe.
    if (style(start).display.startsWith("inline")) {
      const first = textNodes(start)[0];
      return first ? this.textBreak(first, 0) : null;
    }

    const split = this.splitTableAfter(start);
    if (split) return split;

    // Coupure avant un bloc : les titres qui le précèdent passent avec lui.
    return keptStart(start, this.rendered) !== start ? this.before(start) : null;
  }

  /**
   * Tableau (seul, ou précédé de titres à garder avec lui) passé en entier dans la colonne suivante
   * (Firefox ne le coupe pas) : on le coupe ici.
   */
  private splitTableAfter(el: Node): Cut {
    const table = isElement(el) ? tableAfter(el) : null;
    return table && this.tableSplit(table);
  }

  /** Coupure dans un paragraphe : au début d'un mot, deux lignes au moins de chaque côté. */
  private textBreak(text: Text, offset: number): Cut {
    const b = this.bounds;
    const block = text.parentElement?.closest<HTMLElement>(TEXT_BLOCKS);
    const at = wordStartAt(text.data, offset);
    const atWord = at !== offset ? this.from((r) => setStartAt(r, text, at)) : null;
    if (!block || !this.rendered.contains(block)) return atWord;
    const tolerance = lineTolerance(block);
    const breakKey = charKey(text, at, b);
    if (breakKey === null) return atWord;
    // Lignes restant sur la page : celles d'avant la coupure, et la sienne si elle n'en est pas le début.
    const nodes = textNodes(block);
    const index = nodes.indexOf(text);
    const prior = at > 0 ? charKey(text, at - 1, b) : index > 0 ? charKey(nodes[index - 1], nodes[index - 1].length - 1, b) : null;
    const midLine = prior !== null && Math.abs(prior - breakKey) < tolerance;
    const lines = lineKeys(block, tolerance, b).filter((k) => k < breakKey - tolerance);
    const above = lines.length + (midLine ? 1 : 0);
    // Lignes à garder de chaque côté : deux, trois pour un bloc de code (voir leadIn.ts).
    const code = block.tagName === "PRE";
    const keep = code ? CODE_LINES : 2;
    if (above < keep) return this.before(block) ?? atWord;
    // Lignes passant sur la page suivante, d'après la longueur du texte : dans les colonnes de
    // débordement, Firefox ne le dispose pas comme il le sera sur la page.
    const width = block.getBoundingClientRect().width;
    const range = block.ownerDocument.createRange();
    let tail = 0;
    let tailText = "";
    for (const node of index < 0 ? [] : nodes.slice(index)) {
      range.selectNodeContents(node);
      if (node === text) range.setStart(node, at);
      for (const r of range.getClientRects()) tail += r.width;
      tailText += node === text ? node.data.slice(at) : node.data;
    }
    // (le code va à la ligne à chaque saut de ligne : ses lignes se comptent)
    const below = code
      ? codeLines(tailText)
      : Math.max(1, Math.ceil(tail / Math.max(1, width) - 0.02));
    // Le reste du paragraphe n'est connu que s'il a été placé sur la page ; Paged.js a pu s'arrêter
    // avant la fin, mais s'il n'en manque que quelques caractères, ils tiennent sur la dernière ligne.
    const source = this.fixes.source(block);
    const squash = (s: string | null) => (s ?? "").replace(/\s+/g, "");
    const whole = squash(source?.textContent ?? null);
    const here = squash(block.textContent);
    const found = source && here ? whole.lastIndexOf(here) : -1;
    const complete = found >= 0 && whole.length - (found + here.length) <= 12;
    if (complete && below < keep) {
      // Des lignes de plus passent sur la page suivante : celle de la coupure, puis les précédentes.
      const more = keep - below;
      if (above - more < keep) return this.before(block) ?? atWord;
      const keys = midLine ? [...lines, breakKey] : lines;
      const pos = lineStart(block, keys[keys.length - more], tolerance, b);
      if (pos) return this.from((r) => setStartAt(r, pos.node, pos.offset));
    }
    return atWord;
  }

  /** Coupure entre deux rangées de tableau : deux rangées au moins de chaque côté. */
  private rowBreak(row: HTMLElement): Cut {
    const body = row.parentElement;
    const table = row.closest("table");
    if (!body || !table) return null;
    const box = table.parentElement?.classList.contains("table") ? table.parentElement : table;
    const rows = [...body.children].filter((r): r is HTMLElement => r.tagName === "TR");
    const index = rows.indexOf(row);
    if (index < 0) return null;
    if (index < 2) return this.before(box) ?? this.from((r) => r.setStartBefore(row));
    const source = this.fixes.source(body);
    const sourceRows = source ? [...source.children].filter((r) => r.tagName === "TR") : [];
    const lastRef = (sourceRows[sourceRows.length - 1] as HTMLElement | undefined)?.dataset.ref;
    const complete = !!lastRef && rows[rows.length - 1].dataset.ref === lastRef;
    const after = rows.length - index;
    if (complete && after < 2 && index - (2 - after) >= 2) {
      const target = rows[rows.length - 2];
      return this.from((r) => r.setStartBefore(target));
    }
    return this.from((r) => r.setStartBefore(row));
  }

  /**
   * Tableau qui ne tient pas en bas de la page : Firefox le fait passer en entier dans la colonne
   * suivante. Les rangées qui tiennent sous ce qui précède restent sur la page (deux au moins de
   * chaque côté) ; sinon, le tableau passe en entier sur la page suivante, avec son titre.
   */
  private tableSplit(box: HTMLElement): Cut {
    const table = box.tagName === "TABLE" ? (box as HTMLTableElement) : box.querySelector<HTMLTableElement>(":scope > table");
    const body = table?.tBodies[0];
    if (!table || !body) return null;
    // Paged.js n'a peut-être placé qu'une partie des rangées : les autres sont ajoutées le temps de
    // mesurer, pour connaître les largeurs et le nombre de rangées du tableau entier.
    const placed = [...body.rows];
    const source = this.fixes.source(body);
    const lastRef = placed[placed.length - 1]?.dataset.ref;
    const sourceRows = source ? [...source.children].filter((r) => r.tagName === "TR") : [];
    const after = sourceRows.findIndex((r) => (r as HTMLElement).dataset.ref === lastRef);
    const missing = after < 0 ? [] : sourceRows.slice(after + 1).map((r) => {
      const clone = r.cloneNode(true) as HTMLElement;
      for (const node of [clone, ...clone.querySelectorAll<HTMLElement>("[data-ref]")]) node.removeAttribute("data-ref");
      return clone;
    });
    body.append(...missing);
    try {
      return this.splitRows(box, table, placed, [...body.rows]);
    } finally {
      for (const clone of missing) clone.remove();
    }
  }

  private splitRows(box: HTMLElement, table: HTMLTableElement, placed: HTMLTableRowElement[], rows: HTMLTableRowElement[]): Cut {
    const b = this.bounds;
    // Les titres gardés avec le tableau se placent sous ce qui les précède, puis le tableau.
    const first = keptStart(box, this.rendered);
    const prev = previousBox(first);
    if (rows.length < 4 || !prev) return null;
    const prevRect = prev.getBoundingClientRect();
    // Ce qui précède doit être resté sur la page (première colonne).
    if (flowKey(prevRect, b) >= 1e7) return null;
    const margin = (el: Element, side: "marginTop" | "marginBottom") => parseFloat(style(el)[side]) || 0;
    let top = prevRect.bottom;
    let above: Element = prev;
    for (let el: HTMLElement | null = first as HTMLElement; el; el = nextBox(el)) {
      top += Math.max(margin(above, "marginBottom"), margin(el, "marginTop"));
      if (el === box) break;
      top += el.getBoundingClientRect().height;
      above = el;
    }
    const boxTop = box.getBoundingClientRect().top;
    const firstTop = rows[0].getBoundingClientRect().top;
    // Hauteur au-dessus des rangées (en-tête du tableau, bordure) et marge pour la bordure du bas.
    const head = firstTop - boxTop;
    let fit = 0;
    for (let i = 0; i < rows.length; i++) {
      const bottom = top + head + (rows[i].getBoundingClientRect().bottom - firstTop) + 2;
      if (bottom > b.bottom) break;
      fit = i + 1;
    }
    fit = Math.min(fit, rows.length - 2, placed.length - 1);
    if (fit < 2) return null;
    const cut = placed[fit];
    // Les deux morceaux gardent les largeurs du tableau entier.
    const widths = !table.querySelector(":scope > colgroup") && measureColumns(table);
    if (widths && table.dataset.ref) {
      this.fixes.columns.set(table.dataset.ref, widths);
      setColumns(table, widths);
    }
    return this.from((r) => r.setStartBefore(cut));
  }
}

/**
 * Numéros de page du document découpé par Paged.js, calculés comme il le fait pour target-counter
 * (remises à zéro et incréments du compteur page de chaque page).
 */
function pageNumbers(pages: HTMLElement[]): number[] {
  let n = 0;
  return pages.map((page) => {
    const style = view(page).getComputedStyle(page);
    const reset = style.counterReset.replace("page", "").trim();
    const increment = style.counterIncrement.replace("page", "").trim();
    if (reset !== "none" && reset !== "") n = parseInt(reset, 10) || 0;
    if (increment !== "none" && increment !== "") n += parseInt(increment, 10) || 0;
    return n;
  });
}

/**
 * Sommaire et table des figures : chaque entrée reçoit le numéro de la page où tombe réellement son
 * titre ou son image une fois le document découpé (ceux des feuilles à l'écran peuvent différer).
 */
export function numberTocPages(doc: Document) {
  const pages = [...doc.querySelectorAll<HTMLElement>(".pagedjs_page")];
  if (!pages.length) return;
  const numbers = pageNumbers(pages);
  for (const link of doc.querySelectorAll<HTMLAnchorElement>(".toc a[href^='#']")) {
    const number = link.querySelector(".toc-page");
    if (!number) continue;
    let id = link.getAttribute("href")!.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      /* identifiant laissé tel quel */
    }
    const target = doc.getElementById(id);
    const k = target ? pages.findIndex((p) => p.contains(target)) : -1;
    if (k >= 0) number.textContent = String(numbers[k]);
  }
}
