import { restorePage, trashPage, type PageMeta } from "../data/pages";
import { subtreeIds } from "../data/tree";
import { translate } from "../i18n";
import { useStore, type Route } from "../store";
import { isMac } from "../util/platform";

/**
 * Suppressions annulables avec Ctrl+Z (hors champ de saisie et hors éditeur) ou le bouton
 * « Annuler » du message. Chaque entrée ne s'annule qu'une fois.
 */
type UndoEntry = { run: () => Promise<void>; done: boolean };
const undoStack: UndoEntry[] = [];
const UNDO_LIMIT = 30;

function pushUndo(run: () => Promise<void>): () => Promise<void> {
  const entry: UndoEntry = { run, done: false };
  undoStack.push(entry);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  return () => runUndo(entry);
}

async function runUndo(entry: UndoEntry) {
  if (entry.done) return;
  entry.done = true;
  const i = undoStack.indexOf(entry);
  if (i >= 0) undoStack.splice(i, 1);
  await entry.run();
}

export const canUndo = () => undoStack.length > 0;

/** Annule la dernière suppression ; renvoie false s'il n'y a rien à annuler. */
export async function undoLast(): Promise<boolean> {
  const entry = undoStack[undoStack.length - 1];
  if (!entry) return false;
  await runUndo(entry);
  const lang = useStore.getState().lang;
  useStore.setState({ toast: { message: translate(lang, "restoredFromTrash") } });
  return true;
}

/** Retire de l'affichage (onglets, page courante) les pages qui viennent de partir à la corbeille. */
function leaveTrashed(gone: Set<string>) {
  const { route, tabs, tab, navigate } = useStore.getState();
  // Les autres onglets ouverts sur la branche supprimée reviennent à l'accueil.
  const inTrash = (r: Route) => r.view === "page" && gone.has(r.id);
  if (tabs.some((r, i) => i !== tab && inTrash(r)))
    useStore.setState({ tabs: tabs.map((r, i) => (i !== tab && inTrash(r) ? ({ view: "home" } as Route) : r)) });
  if (inTrash(route)) navigate({ view: "home" });
}

/** Met une page à la corbeille et propose d'annuler (bouton du message ou Ctrl+Z). */
export async function moveToTrash(page: PageMeta) {
  const { navigate, refreshPages, refreshDue } = useStore.getState();
  // La page et toutes ses sous-pages disparaissent ensemble.
  const gone = subtreeIds(useStore.getState().pages, page.id);
  await trashPage(page.id);
  await refreshPages();
  await refreshDue();
  const wasOpen = (() => {
    const r = useStore.getState().route;
    return r.view === "page" && gone.has(r.id);
  })();
  leaveTrashed(gone);
  const undo = pushUndo(async () => {
    await restorePage(page.id);
    await refreshPages();
    await refreshDue();
    if (wasOpen) navigate({ view: "page", id: page.id });
  });
  const lang = useStore.getState().lang;
  useStore.setState({
    toast: {
      message: translate(lang, "trashed"),
      action: { label: `${translate(lang, "undoAction")} (${undoHint()})`, run: () => void undo() },
    },
  });
}

/** Met plusieurs pages à la corbeille d'un coup ; une seule annulation les restaure toutes. */
export async function moveManyToTrash(pages: PageMeta[]) {
  if (pages.length === 0) return;
  if (pages.length === 1) return moveToTrash(pages[0]);
  const { refreshPages, refreshDue } = useStore.getState();
  const all = useStore.getState().pages;
  const gone = new Set(pages.flatMap((p) => [...subtreeIds(all, p.id)]));
  for (const page of pages) await trashPage(page.id);
  await refreshPages();
  await refreshDue();
  leaveTrashed(gone);
  const undo = pushUndo(async () => {
    for (const page of pages) await restorePage(page.id);
    await refreshPages();
    await refreshDue();
  });
  const lang = useStore.getState().lang;
  useStore.setState({
    toast: {
      message: `${pages.length} × ${translate(lang, "trashed").toLowerCase()}`,
      action: { label: `${translate(lang, "undoAction")} (${undoHint()})`, run: () => void undo() },
    },
  });
}

const undoHint = () => (isMac ? "⌘Z" : "Ctrl+Z");
