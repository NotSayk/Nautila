import { filterSuggestionItems, formatKeyboardShortcut, insertOrUpdateBlockForSlashMenu } from "@blocknote/core";
import { syntaxHighlighter } from "./highlight";
import { en, fr } from "@blocknote/core/locales";
import { withCollaboration, yDocToBlocks } from "@blocknote/core/yjs";
import { BlockNoteView } from "@blocknote/mantine";
import "@blocknote/mantine/style.css";
import "@blocknote/core/fonts/inter.css";
import {
  FormattingToolbar,
  FormattingToolbarController,
  getDefaultReactSlashMenuItems,
  getFormattingToolbarItems,
  SuggestionMenuController,
  TableHandlesController,
  useCreateBlockNote,
  type DefaultReactSuggestionItem,
} from "@blocknote/react";
import {
  getMultiColumnSlashMenuItems,
  locales as columnLocales,
  multiColumnDropCursor,
} from "@blocknote/xl-multi-column";
import {
  Columns2,
  FileText,
  Layers,
  RectangleHorizontal,
  RectangleVertical,
  SeparatorHorizontal,
  BookOpenText,
  MoveVertical,
  Superscript,
  Images,
  ListTree,
  Mic,
  PenLine,
  MessageSquareQuote,
  LibraryBig,
  Quote,
  RefreshCw,
  Sigma,
  Table2,
} from "lucide-react";
import { forwardRef, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { countText, countWords, extract, type Extracted } from "../data/extract";
import { Comments } from "./Comments";
import { CopyBlockButton } from "./CopyBlock";
import { CropHost, ImageToolbarButtons } from "./ImageTools";
import { inkArray } from "./ink";
import { FontSelect, FontSizeSelect } from "./textStyles";
import { TableSizePicker } from "./TableSizePicker";
import { TableExtendButton, TableRowHeights } from "./TableRowResize";
import { emptyRows } from "./tableRows";
import { currentSection, pageBreakShortcut, setTextSpacers, sheetSpacers, type TextSpacer } from "./pageFlow";
import { askCitePicker, SyncChain } from "./extras";
import { forgetHistory, separateHistory, undoRevive } from "./undoRevive";
import { shrinkImage } from "./image";
import { mathInput } from "./mathInput";
import { lastTextBlock } from "./parse";
import { knownLanguages, markdownBlocks } from "./markdownBlocks";
import { applyDocStyleChange } from "./docStyle";
import { layoutSettings } from "./layoutSettings";
import { resolveFileUrl, saveFile, watchSharedFiles } from "../data/files";
import { createPage, getPageDoc, savePageContent } from "../data/pages";
import { pendingBlocks, pendingHtml, pendingMarkdown } from "../data/templates";
import {
  covers,
  editsToApply,
  markApplied,
  PENDING_EDITS_EVENT,
  pendingEdits,
  readPendingEdits,
  type PendingEdit,
} from "../data/pendingEdits";
import { snapshot } from "../data/versions";
import { blockUrl, resolveBlockRefs, type PatchOp } from "../data/pagePatch";
import { writeDocLayout } from "./sheetSettings";
import { useT } from "../i18n";
import { useStore } from "../store";
import { claimEdits, REMOTE_DOC_EVENT } from "../sync/engine";
import { knownRole, startShareSession, type ShareRole } from "../sync/share";
import { fromBase64, toBase64 } from "../util/base64";
import { notify } from "../views/dialogs";
import { schema, type NautilaBlock, type NautilaEditor } from "./schema";

/** Origine des modifications reçues d'un autre exemplaire du même contenu. */
const LOCAL_ECHO = "local-echo";

const CURSOR_COLORS = ["#2383e2", "#d44c47", "#448361", "#9065b0", "#d9730d", "#c14c8a", "#0b6e99"];
/** Couleur de curseur stable pour un identifiant donné. */
function userColor(name: string) {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return CURSOR_COLORS[hash % CURSOR_COLORS.length];
}

/**
 * Libération d'un document et de sa présence (le second lance un minuteur). Différée : le même document
 * peut être remonté aussitôt (double montage de React en développement), et l'enregistrement de sortie
 * doit pouvoir finir.
 */
const pendingDestroy = new WeakMap<Y.Doc, ReturnType<typeof setTimeout>>();
function releaseDoc(doc: Y.Doc, awareness: Awareness, onDestroy?: () => void) {
  pendingDestroy.set(
    doc,
    setTimeout(() => {
      onDestroy?.();
      try {
        awareness.destroy();
        doc.destroy();
      } catch {
        /* déjà détruits */
      }
    }, 1000),
  );
}

/**
 * Document de chaque page dont l'éditeur vient d'être démonté. L'éditeur est remonté quand la mise
 * en page change (page libre ↔ feuilles A4, y compris choisie par un autre participant) : il reprend
 * alors ce document, avec tout ce qui a été écrit depuis l'ouverture, au lieu de repartir du contenu
 * chargé à l'ouverture (et de l'enregistrer par-dessus le texte récent).
 */
type LiveDoc = { initial: string | null; doc: Y.Doc; awareness: Awareness; mounted: number };
const liveDocs = new Map<string, LiveDoc>();

/**
 * Opérations sur les blocs demandées par un connecteur IA (voir data/pagePatch.ts) : seuls les blocs
 * visés sont remplacés, les autres restent tels quels (dessins, largeurs, identifiants compris).
 */
function applyPatch(editor: NautilaEditor, ops: PatchOp[], doc: Y.Doc) {
  // Adresses des images désignées par leur bloc, relevées avant que leurs blocs ne soient retirés.
  const before = editor.document as never as Parameters<typeof blockUrl>[0];
  editor.transact(() => {
    for (const op of ops) {
      const blocks = op.markdown.trim()
        ? (resolveBlockRefs(markdownBlocks(editor, op.markdown, doc), (id) => blockUrl(before, id)) as never[])
        : [];
      const existing = op.remove.filter((id) => editor.getBlock(id));
      if (existing.length) {
        if (blocks.length) editor.replaceBlocks(existing, blocks);
        else editor.removeBlocks(existing);
        continue;
      }
      if (!blocks.length) continue;
      // Après le bloc `after` (au début s'il est null ; à la fin s'il a disparu entre-temps).
      const ref = op.after ? editor.getBlock(op.after) : undefined;
      const now = editor.document;
      if (ref) editor.insertBlocks(blocks, ref, "after");
      else if (op.after === null && now.length) editor.insertBlocks(blocks, now[0], "before");
      else if (now.length) editor.insertBlocks(blocks, now[now.length - 1], "after");
    }
  });
}

/** Entrées regroupées (ordre du premier élément de chaque groupe) : un groupe n'apparaît qu'une fois. */
function byGroup<T extends { group?: string }>(items: T[]): T[] {
  const order = new Map<string | undefined, number>();
  for (const item of items) if (!order.has(item.group)) order.set(item.group, order.size);
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => order.get(a.item.group)! - order.get(b.item.group)! || a.i - b.i)
    .map((x) => x.item);
}

export type PageEditorHandle = {
  /** Markdown du contenu, ou des blocs donnés (préparés pour l'export). */
  toMarkdown: (blocks?: unknown[]) => string;
  applyTemplate: (blocks: NautilaBlock[]) => void;
  wordCount: () => number;
  /** Mots et caractères de la page. */
  textStats: () => { words: number; chars: number };
  /** Blocs du contenu, pour l'export. */
  blocks: () => unknown[];
  /** Blocs d'un autre contenu Yjs enregistré (base64), lus avec le même schéma. */
  readDoc: (ydoc: string) => unknown[];
  /** Place le curseur au début du contenu. */
  focus: () => void;
  /** Place le curseur à la fin du contenu (une ligne vide est ajoutée après un bloc non textuel). */
  focusEnd: () => void;
  /** Texte brut de la page. */
  bodyText: () => string;
  /** État Yjs courant, en base64. */
  docState: () => string;
  /** Donne la légende `text` aux images qui n'en ont pas ; renvoie leur nombre. */
  addCaptions: (text: string) => number;
  /** Espaces de coupure des feuilles A4 (voir pageFlow.tsx). */
  setSheetSpacers: (spacers: TextSpacer[]) => void;
  /** Éditeur lui-même (actions sur les feuilles). */
  editor: () => NautilaEditor;
};

type Props = {
  pageId: string;
  /** Document Yjs de la page, une fois créé (null au démontage) : les dessins y sont gardés. */
  onDoc?: (doc: Y.Doc | null) => void;
  /** État Yjs enregistré (base64), ou null pour une page neuve. */
  initialDoc: string | null;
  editable?: boolean;
  /** Réindexe le contenu dès l'ouverture (après une restauration ou un modèle). */
  saveOnMount?: boolean;
  /** Page partagée en direct : identifiant de la salle, et retour d'état pour l'en-tête. */
  shareId?: string | null;
  onShareState?: (state: { online: boolean; peers: number; role: ShareRole }) => void;
  /** Intégré dans un autre contenu (bloc synchronisé) : sans marge ni zone de clic en bas. */
  embedded?: boolean;
  /** Affichage seul d'un contenu qui n'appartient pas à cet appareil : rien n'est enregistré. */
  ephemeral?: boolean;
  /** Remplace la résolution des fichiers joints (page publique). */
  fileResolver?: (url: string) => Promise<string>;
  /** Panneau des commentaires ouvert, et retour du nombre de commentaires non résolus. */
  commentsOpen?: boolean;
  onCommentCount?: (count: number) => void;
  onCloseComments?: () => void;
  /** Appelé à la première modification du contenu. */
  onFirstEdit?: () => void;
};

export const PageEditor = forwardRef<PageEditorHandle, Props>(function PageEditor(
  {
    pageId,
    initialDoc,
    editable = true,
    saveOnMount,
    shareId,
    onShareState,
    embedded,
    ephemeral,
    fileResolver,
    commentsOpen,
    onCommentCount,
    onCloseComments,
    onFirstEdit,
    onDoc,
  },
  ref,
) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const dark = useStore((s) => s.dark);
  const pages = useStore((s) => s.pages);

  // (Seulement pour l'éditeur principal de la page : l'ancien est encore monté quand le nouveau se crée.)
  const reusable = !embedded && !ephemeral;
  const live = useMemo(() => {
    const previous = reusable ? liveDocs.get(pageId) : undefined;
    if (previous && previous.initial === initialDoc) return previous;
    const d = new Y.Doc();
    if (initialDoc) Y.applyUpdate(d, fromBase64(initialDoc));
    const entry: LiveDoc = { initial: initialDoc, doc: d, awareness: new Awareness(d), mounted: 0 };
    if (reusable) liveDocs.set(pageId, entry);
    return entry;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDoc]);
  const { doc, awareness } = live;
  const reusableRef = useRef(reusable);
  reusableRef.current = reusable;
  const editableRef = useRef(editable);
  editableRef.current = editable;
  useEffect(() => {
    onDoc?.(doc);
    return () => onDoc?.(null);
  }, [doc, onDoc]);
  useEffect(() => {
    clearTimeout(pendingDestroy.get(doc));
    live.mounted++;
    return () => {
      live.mounted--;
      releaseDoc(doc, awareness, () => {
        if (live.mounted === 0 && liveDocs.get(pageId) === live) liveDocs.delete(pageId);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live]);
  const username = useStore((s) => s.sync.username);
  const initialName = useRef(username);
  initialName.current = username;
  const chain = useContext(SyncChain);
  const syncChain = useMemo(() => [...chain, pageId], [chain, pageId]);
  const connected = useStore((s) => s.sync.status !== "off");

  // Fichiers de la page partagée ajoutés par les autres participants : demandés au serveur.
  // (Inscrit pendant le rendu, pour que les blocs puissent les demander dès leur affichage.)
  const sharedFiles = useMemo(() => (shareId ? watchSharedFiles(shareId) : null), [shareId]);
  useEffect(() => () => sharedFiles?.(), [sharedFiles]);

  // Session en direct : ouverte tant que la page partagée est affichée et le compte connecté.
  const shareStateRef = useRef(onShareState);
  shareStateRef.current = onShareState;
  /** Page partagée : version des autres reçue (les modifications en attente peuvent alors s'appliquer). */
  const shareSynced = useMemo(
    () => ({ shareId: null as string | null, done: false, waiting: null as (() => void) | null }),
    [],
  );
  shareSynced.shareId = shareId && connected ? shareId : null;
  useEffect(() => {
    if (!shareId || !connected) return;
    const state: { online: boolean; peers: number; role: ShareRole } = {
      online: false,
      peers: 0,
      role: knownRole(shareId),
    };
    const report = (patch: Partial<typeof state>) => shareStateRef.current?.({ ...Object.assign(state, patch) });
    const stop = startShareSession(shareId, doc, awareness, {
      onPeers: (peers) => report({ peers }),
      onState: (online) => {
        if (online && !shareSynced.done) {
          shareSynced.done = true;
          shareSynced.waiting?.();
        }
        report({ online });
      },
      onRole: (role) => report({ role }),
    });
    return () => {
      stop();
      shareStateRef.current?.({ online: false, peers: 0, role: state.role });
    };
  }, [shareId, connected, doc, awareness]);

  const editor: NautilaEditor = useCreateBlockNote(
    withCollaboration({
      schema,
      domAttributes: { editor: { "aria-label": t("editorLabel") } },
      dictionary: {
        ...(lang === "fr" ? fr : en),
        multi_column: columnLocales[lang],
      },
      extensions: [syntaxHighlighter, mathInput, pageBreakShortcut, sheetSpacers, undoRevive, layoutSettings(lang)],
      dropCursor: multiColumnDropCursor,
      uploadFile: async (file: File) => {
        try {
          // Les très grandes images sont réduites avant d'être gardées dans la base.
          return await saveFile(await shrinkImage(file));
        } catch (err) {
          notify(t("fileTooLarge"));
          throw err;
        }
      },
      resolveFileUrl: fileResolver ?? resolveFileUrl,
      collaboration: {
        fragment: doc.getXmlFragment("doc"),
        // Le nom est mis à jour plus bas, sans recréer l'éditeur (ce qui ferait perdre le curseur).
        user: { name: initialName.current ?? "…", color: userColor(initialName.current ?? "") },
        provider: { awareness },
      },
    }),
    [doc, lang, awareness],
  );
  useEffect(() => {
    awareness.setLocalStateField("user", { name: username ?? "…", color: userColor(username ?? "") });
  }, [awareness, username]);

  useImperativeHandle(
    ref,
    () => ({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      toMarkdown: (blocks) => editor.blocksToMarkdownLossy(blocks as any),
      applyTemplate: (blocks) => void editor.replaceBlocks(editor.document, blocks),
      blocks: () => editor.document,
      readDoc: (ydoc) => {
        const other = new Y.Doc();
        Y.applyUpdate(other, fromBase64(ydoc));
        return yDocToBlocks(editor, other, "doc");
      },
      focus: () => {
        editor.setTextCursorPosition(editor.document[0], "start");
        editor.focus();
      },
      focusEnd: () => focusEnd(),
      setSheetSpacers: (spacers) => editor.prosemirrorView && setTextSpacers(editor.prosemirrorView, spacers),
      editor: () => editor,
      addCaptions: (text) => {
        const targets: string[] = [];
        const walk = (blocks: typeof editor.document) => {
          for (const b of blocks) {
            const props = b.props as { url?: string; caption?: string };
            if (b.type === "image" && props.url && !props.caption?.trim()) targets.push(b.id);
            walk(b.children);
          }
        };
        walk(editor.document);
        if (targets.length)
          editor.transact(() => {
            for (const id of targets) editor.updateBlock(id, { props: { caption: text } } as never);
          });
        return targets.length;
      },
      bodyText: () => extract(editor.document as never).body,
      docState: () => toBase64(Y.encodeStateAsUpdate(doc)),
      wordCount: () => countWords(editor.document as never),
      textStats: () => countText(editor.document as never),
    }),
    [editor, doc],
  );

  // Enregistrement différé à chaque modification, et immédiat quand on quitte.
  const editorRef = useRef(editor);
  editorRef.current = editor;
  const onFirstEditRef = useRef(onFirstEdit);
  onFirstEditRef.current = onFirstEdit;
  const tRef = useRef(t);
  tRef.current = t;
  useEffect(() => {
    const instance = {};
    // `timer` sert au délai d'enregistrement comme aux nouveaux essais ; `dirty` : du contenu n'est pas encore gardé.
    let timer: ReturnType<typeof setTimeout> | undefined;
    let dirty = false;
    let running = false;
    let again = false;
    let failures = 0;
    let disposed = false;
    let lastExtracted: Extracted | undefined;
    const save = async () => {
      clearTimeout(timer);
      timer = undefined;
      if (ephemeral || !dirty) return;
      // Un enregistrement est déjà en cours : il recommencera quand il aura fini.
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        do {
          again = false;
          dirty = false;
          try {
            // Le contenu est relu à chaque essai ; après la fermeture de l'éditeur, le dernier relevé sert.
            if (!disposed || !lastExtracted) lastExtracted = extract(editorRef.current.document as never);
            // (pendant la fermeture, `disposed` n'est pas encore posé : le relevé est refait à jour)
            await savePageContent(pageId, toBase64(Y.encodeStateAsUpdate(doc)), lastExtracted);
            failures = 0;
          } catch (err) {
            // La modification n'est jamais abandonnée : nouvel essai avec un délai croissant (1 s, 2 s, 4 s… 30 s max).
            console.error("Enregistrement de la page impossible", err);
            dirty = true;
            failures++;
            if (failures === 1 || failures % 5 === 0)
              useStore.setState({ toast: { message: tRef.current("saveRetry") } });
            if (!disposed || failures < 10) timer = setTimeout(save, Math.min(30_000, 1000 * 2 ** (failures - 1)));
            return;
          }
        } while (again);
        void useStore.getState().refreshDue();
      } finally {
        running = false;
      }
    };
    const flush = () => (timer || dirty) && void save();
    let edited = false;
    // Empreinte du contenu sans les identifiants de blocs : sert à ignorer les écritures d'initialisation.
    // (les dessins comptent aussi : un premier trait sur une page intacte doit être enregistré)
    const signature = () =>
      JSON.stringify([editorRef.current.document, inkArray(doc).length, doc.getMap("sheet").toJSON()], (k, v) => (k === "id" ? undefined : v));
    let baseline: string | undefined;
    try {
      baseline = signature();
    } catch {
      /* éditeur pas encore prêt : toute écriture comptera comme une modification */
    }
    const onUpdate = (update: Uint8Array, origin: unknown) => {
      const remote = origin === LOCAL_ECHO;
      if (!edited && !remote) {
        // L'ouverture de la page peut écrire dans le document (normalisation) sans rien changer au contenu.
        let same = false;
        try {
          same = baseline !== undefined && signature() === baseline;
        } catch {
          /* contenu illisible : on le tient pour modifié */
        }
        if (same) return;
        onFirstEditRef.current?.();
        edited = true;
      }
      // Le même contenu peut être affiché deux fois (bloc synchronisé) : les autres exemplaires
      // reçoivent la modification tout de suite, sans attendre l'enregistrement.
      if (!remote)
        window.dispatchEvent(
          new CustomEvent(REMOTE_DOC_EVENT, { detail: { id: pageId, ydoc: toBase64(update), from: instance } }),
        );
      // Une modification distante est enregistrée ici aussi, mais n'est pas une « première modification ».
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(save, 600);
    };
    const onHide = () => document.visibilityState === "hidden" && flush();

    // Modifications de la même page arrivées d'un autre appareil : fusion en direct.
    const onRemote = (e: Event) => {
      const { id, ydoc, from } = (e as CustomEvent<{ id: string; ydoc: string; from?: object }>).detail;
      if (id !== pageId || from === instance) return;
      Y.applyUpdate(doc, fromBase64(ydoc), LOCAL_ECHO);
      // Modifications qui attendaient cette version du document : nouvel essai.
      if (queued.length) applyEdits();
    };
    window.addEventListener(REMOTE_DOC_EVENT, onRemote);
    doc.on("update", onUpdate);
    const markdown = pendingMarkdown.get(pageId);
    const html = pendingHtml.get(pageId);
    const blocks = pendingBlocks.get(pageId);
    if (blocks !== undefined) {
      pendingBlocks.delete(pageId);
      const current = editorRef.current;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      current.replaceBlocks(current.document, blocks as any);
      forgetHistory(current);
    } else if (html !== undefined) {
      pendingHtml.delete(pageId);
      const current = editorRef.current;
      current.replaceBlocks(current.document, knownLanguages(current.tryParseHTMLToBlocks(html)));
      forgetHistory(current);
    } else if (markdown !== undefined) {
      pendingMarkdown.delete(pageId);
      const current = editorRef.current;
      current.replaceBlocks(current.document, markdownBlocks(current, markdown, doc));
      forgetHistory(current);
    } else if (saveOnMount) {
      dirty = true;
      void save();
    }

    // Modifications demandées par un connecteur IA (voir data/pendingEdits.ts). Une page partagée
    // attend d'avoir reçu la version des autres : remplacer une copie en retard doublerait le texte.
    // De même, une modification n'est appliquée que sur un document qui contient la version sur
    // laquelle le serveur l'a calculée, et seulement si le serveur la confie à cet appareil : deux
    // appareils qui l'appliqueraient chacun garderaient, une fois fusionnés, les deux textes.
    let queued: PendingEdit[] = [];
    let editsTimer: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let editsBusy = false;
    let editsAgain = false;
    const apply = (todo: PendingEdit[]) => {
      const current = editorRef.current;
      separateHistory(current);
      for (const edit of todo) {
        // Version gardée juste avant chaque modification : elle se défait depuis l'historique de la page.
        try {
          void snapshot(pageId, toBase64(Y.encodeStateAsUpdate(doc)), extract(current.document as never).body, true);
        } catch {
          /* historique indisponible : la modification est faite quand même */
        }
        // Style d'abord : les largeurs d'image en pourcentage suivent les nouvelles marges.
        if (edit.theme !== undefined || edit.style !== undefined)
          applyDocStyleChange(doc, { theme: edit.theme, style: edit.style });
        if (edit.patch) applyPatch(current, edit.patch, doc);
        else if (edit.mode && edit.markdown !== undefined) {
          const blocks = markdownBlocks(current, edit.markdown, doc);
          const all = current.document;
          const last = all[all.length - 1];
          const blank = all.length === 1 && last.type === "paragraph" && !(last.content as unknown[])?.length;
          if (edit.mode === "replace" || blank || !last) current.replaceBlocks(all, blocks);
          else current.insertBlocks(blocks, last, "after");
        }
        doc.transact(() => {
          if (edit.layout !== undefined) writeDocLayout(doc, edit.layout);
          markApplied(doc, edit.id);
        });
      }
      separateHistory(current);
    };
    const runEdits = async () => {
      do {
        editsAgain = false;
        // Déjà appliquées ici, ou reçues appliquées d'un autre appareil : rien à faire.
        queued = editsToApply(doc, queued);
        if (disposed || !editableRef.current) {
          queued = [];
          break;
        }
        // Calculées sur une version que ce document n'a pas encore reçue : la synchronisation l'apportera
        // (une modification distante relance l'essai).
        const ready = queued.filter((e) => covers(doc, e.sv));
        if (!ready.length) break;
        const granted = await claimEdits(pageId, ready.map((e) => e.id));
        if (disposed) return;
        if (granted === null) {
          // Serveur injoignable : nouvel essai plus tard.
          retryTimer = setTimeout(applyEdits, 30_000);
          break;
        }
        // Refusées : un autre appareil les applique ; son document arrivera par la synchronisation.
        const allowed = new Set(granted);
        queued = queued.filter((e) => !ready.includes(e));
        const todo = editsToApply(doc, ready).filter((e) => allowed.has(e.id));
        if (todo.length && !disposed && editableRef.current) apply(todo);
      } while (editsAgain);
      if (!queued.length) pendingEdits.delete(pageId);
    };
    const applyEdits = () => {
      clearTimeout(editsTimer);
      clearTimeout(retryTimer);
      shareSynced.waiting = null;
      if (editsBusy) {
        editsAgain = true;
        return;
      }
      editsBusy = true;
      void runEdits().finally(() => (editsBusy = false));
    };
    const takeEdits = (edits: PendingEdit[]) => {
      queued.push(...edits.filter((e) => !queued.some((q) => q.id === e.id)));
      if (!shareSynced.shareId || shareSynced.done) return applyEdits();
      shareSynced.waiting = applyEdits;
      clearTimeout(editsTimer);
      editsTimer = setTimeout(applyEdits, 8000);
    };
    // (Retirées de la liste une fois appliquées seulement : l'éditeur peut être remplacé avant,
    // quand le format de la feuille arrive avec le document partagé.)
    const opening = reusableRef.current ? pendingEdits.get(pageId) : undefined;
    if (opening) takeEdits(opening);
    const onEdits = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== pageId || !reusableRef.current) return;
      void getPageDoc(pageId).then(({ markdown }) => {
        const pending = readPendingEdits(markdown);
        if (pending?.edits.length && !disposed) takeEdits(pending.edits);
      });
    };
    window.addEventListener(PENDING_EDITS_EVENT, onEdits);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      clearTimeout(editsTimer);
      clearTimeout(retryTimer);
      if (shareSynced.waiting === applyEdits) shareSynced.waiting = null;
      window.removeEventListener(PENDING_EDITS_EVENT, onEdits);
      doc.off("update", onUpdate);
      window.removeEventListener(REMOTE_DOC_EVENT, onRemote);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      // Dernier relevé du texte, tant que l'éditeur existe : les éventuels nouveaux essais s'en serviront.
      try {
        if (dirty) lastExtracted = extract(editorRef.current.document as never);
      } catch {
        /* éditeur déjà démonté : le relevé précédent reste */
      }
      flush();
      disposed = true;
    };
  }, [doc, pageId]);

  const studyItems = (): DefaultReactSuggestionItem[] => [
    {
      title: t("mathBlock"),
      subtext: t("mathBlockSub"),
      aliases: ["latex", "math", "equation", "formule", "katex"],
      group: t("groupStudy"),
      icon: <Sigma size={18} />,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "mathBlock" }),
    },
    {
      title: t("mathInline"),
      subtext: t("mathInlineSub"),
      aliases: ["latex", "math", "inline", "formule"],
      group: t("groupStudy"),
      icon: <Sigma size={18} />,
      onItemClick: () => editor.insertInlineContent([{ type: "math", props: { latex: "" } }, " "]),
    },
    {
      title: t("flashcard"),
      subtext: t("flashcardSub"),
      aliases: ["card", "carte", "anki", "question", "revision"],
      group: t("groupStudy"),
      icon: <Layers size={18} />,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "flashcard" }),
    },
  ];

  // « /tableau » : la taille se choisit d'abord dans une grille, sous le curseur.
  const [tablePicker, setTablePicker] = useState<DOMRect | null>(null);
  const defaultItems = () =>
    getDefaultReactSlashMenuItems(editor).map((item) =>
      (item as { key?: string }).key === "table"
        ? {
            ...item,
            onItemClick: () => {
              const view = editor.prosemirrorView;
              const at = view.coordsAtPos(view.state.selection.from);
              setTablePicker(new DOMRect(at.left, at.top, 0, at.bottom - at.top));
            },
          }
        : item,
    );
  const insertTable = (rows: number, cols: number) => {
    setTablePicker(null);
    editor.focus();
    insertOrUpdateBlockForSlashMenu(editor, {
      type: "table",
      content: { type: "tableContent", rows: emptyRows(rows, cols) },
    } as never);
  };

  const layoutItems = (): DefaultReactSuggestionItem[] => [
    {
      title: t("pageBreak"),
      subtext: t("pageBreakSub"),
      aliases: ["saut", "page", "break", "nouvelle page", "pagebreak"],
      group: t("groupLayout"),
      badge: formatKeyboardShortcut("Mod+Enter"),
      icon: <SeparatorHorizontal size={18} />,
      onItemClick: () => {
        const inserted = insertOrUpdateBlockForSlashMenu(editor, { type: "pageBreak" } as never);
        // Le curseur continue sous le saut, sur une ligne vide.
        const next = editor.getNextBlock(inserted);
        const empty = next?.type === "paragraph" && Array.isArray(next.content) && next.content.length === 0;
        const target = empty ? next : editor.insertBlocks([{ type: "paragraph" }], inserted, "after")[0];
        editor.setTextCursorPosition(target, "start");
      },
    },
    {
      title: t("coverPage"),
      subtext: t("coverPageSub"),
      aliases: ["garde", "couverture", "cover", "titre", "title page"],
      group: t("groupLayout"),
      icon: <BookOpenText size={18} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, { type: "coverPage" } as never);
      },
    },
    {
      title: t("spacer"),
      subtext: t("spacerSub"),
      aliases: ["espace", "blanc", "space", "spacer", "vspace"],
      group: t("groupLayout"),
      icon: <MoveVertical size={18} />,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, { type: "spacer" } as never);
      },
    },
    ...(
      [
        ["sectionLandscape", "landscape", 1, ["paysage", "landscape", "section"], RectangleHorizontal],
        ["sectionPortrait", "portrait", 1, ["portrait", "section"], RectangleVertical],
        ["sectionTwoColumns", "portrait", 2, ["colonnes", "columns", "article", "section"], Columns2],
      ] as const
    ).map(([key, orientation, columns, aliases, Icon]) => ({
      title: t(key),
      subtext: t("sectionSub"),
      aliases: [...aliases],
      group: t("groupLayout"),
      icon: <Icon size={18} />,
      onItemClick: () => {
        // Les colonnes gardent l'orientation de la section en cours (et inversement).
        const current = currentSection(editor as never);
        insertOrUpdateBlockForSlashMenu(editor, {
          type: "sectionBreak",
          props:
            key === "sectionTwoColumns"
              ? { orientation: current.orientation, columns }
              : { orientation, columns: current.columns },
        } as never);
      },
    })),
    {
      title: t("footnote"),
      subtext: t("footnoteSub"),
      aliases: ["note", "footnote", "bas de page", "renvoi"],
      group: t("groupLayout"),
      icon: <Superscript size={18} />,
      onItemClick: () => editor.insertInlineContent([{ type: "footnote", props: { text: "" } }] as never),
    },
    {
      title: t("callout"),
      subtext: t("calloutSub"),
      aliases: ["callout", "encadre", "note", "info", "attention"],
      group: t("groupLayout"),
      icon: <MessageSquareQuote size={18} />,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "callout" }),
    },
    {
      title: t("toc"),
      subtext: t("tocSub"),
      aliases: ["toc", "sommaire", "table", "contents", "plan"],
      group: t("groupLayout"),
      icon: <ListTree size={18} />,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "toc" }),
    },
    {
      title: t("figureList"),
      subtext: t("figureListSub"),
      aliases: ["figures", "table des figures", "illustrations", "images", "lof"],
      group: t("groupLayout"),
      icon: <Images size={18} />,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "figures" }),
    },
    {
      title: t("syncedBlock"),
      subtext: t("syncedBlockSub"),
      aliases: ["sync", "synchronise", "synced", "miroir"],
      group: t("groupLayout"),
      icon: <RefreshCw size={18} />,
      onItemClick: async () => {
        const source = await createPage({ kind: "synced" });
        insertOrUpdateBlockForSlashMenu(editor, { type: "syncedBlock", props: { sourceId: source.id } });
      },
    },
    {
      title: t("citation"),
      subtext: t("citationSub"),
      aliases: ["cite", "citer", "bibtex", "reference", "source"],
      group: t("groupStudy"),
      icon: <Quote size={18} />,
      onItemClick: () => {
        // Seule cette insertion locale ouvre le choix de la référence.
        askCitePicker();
        editor.insertInlineContent([{ type: "cite", props: { key: "" } }, " "]);
      },
    },
    {
      title: t("bibliography"),
      subtext: t("bibliographySub"),
      aliases: ["bibliographie", "bibliography", "references", "sources"],
      group: t("groupStudy"),
      icon: <LibraryBig size={18} />,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "bibliography" }),
    },
    {
      title: t("sketch"),
      subtext: t("sketchSub"),
      aliases: ["dessin", "croquis", "schema", "draw", "sketch"],
      group: t("groupLayout"),
      icon: <PenLine size={18} />,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "sketch" }),
    },
    {
      title: t("pdfBlock"),
      subtext: t("pdfBlockSub"),
      aliases: ["pdf", "document", "support"],
      group: t("groupLayout"),
      icon: <FileText size={18} />,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "pdf" }),
    },
    {
      title: t("audioNote"),
      subtext: t("audioNoteSub"),
      aliases: ["audio", "micro", "enregistrer", "record", "voice"],
      group: t("groupLayout"),
      icon: <Mic size={18} />,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "audioNote" }),
    },
    {
      title: t("embeddedDb"),
      subtext: t("embeddedDbSub"),
      aliases: ["database", "base", "tableau", "kanban", "table", "calendrier"],
      group: t("groupLayout"),
      icon: <Table2 size={18} />,
      onItemClick: async () => {
        const page = await createPage({ parentId: pageId, kind: "database", title: t("database") });
        await useStore.getState().refreshPages();
        insertOrUpdateBlockForSlashMenu(editor, { type: "databaseEmbed", props: { pageId: page.id } });
      },
    },
    ...getMultiColumnSlashMenuItems(editor).map((item) => ({
      ...item,
      group: t("groupLayout"),
    })),
  ];

  const pageItems = (): DefaultReactSuggestionItem[] =>
    pages
      .filter((p) => p.id !== pageId)
      .map((p) => ({
        title: p.title || t("untitled"),
        group: t("linkPage"),
        icon: p.icon ? <span>{p.icon}</span> : <FileText size={18} />,
        onItemClick: () => editor.insertInlineContent([{ type: "pageLink", props: { pageId: p.id } }, " "]),
      }));

  // Cliquer sous le dernier bloc place le curseur à la fin de ce bloc ; une ligne vide n'est
  // ajoutée que si la page se termine par un bloc non textuel (code, image, tableau…).
  const focusEnd = () => {
    const blocks = editor.document;
    const target =
      lastTextBlock(blocks as never) ??
      editor.insertBlocks([{ type: "paragraph" }], blocks[blocks.length - 1], "after")[0];
    editor.setTextCursorPosition(target as never, "end");
    editor.focus();
  };

  /**
   * Barre de mise en forme regroupée : type de bloc, police et taille ; gras, italique, souligné,
   * barré, couleur, lien ; alignement et retrait ; puis les outils propres au bloc (fichier, image…).
   */
  const toolbarItems = () => {
    const items = getFormattingToolbarItems();
    const byKey = new Map(items.map((el) => [String(el.key), el]));
    const take = (...keys: string[]) =>
      keys.flatMap((k) => {
        const el = byKey.get(k);
        byKey.delete(k);
        return el ? [el] : [];
      });
    const sep = (k: string) => <span key={k} className="nt-toolbar-sep" aria-hidden />;
    return [
      ...take("blockTypeSelect"),
      <FontSelect key="fontSelect" />,
      <FontSizeSelect key="fontSizeSelect" />,
      sep("s1"),
      ...take("boldStyleButton", "italicStyleButton", "underlineStyleButton", "strikeStyleButton", "colorStyleButton", "createLinkButton"),
      sep("s2"),
      ...take("textAlignLeftButton", "textAlignCenterButton", "textAlignRightButton", "nestBlockButton", "unnestBlockButton"),
      ...[...byKey.values()],
      <ImageToolbarButtons key="imageTools" />,
    ];
  };

  return (
    <SyncChain.Provider value={syncChain}>
      <BlockNoteView
        editor={editor}
        editable={editable}
        theme={dark ? "dark" : "light"}
        slashMenu={false}
        formattingToolbar={false}
        tableHandles={false}
        style={{ "--page-break-label": JSON.stringify(t("pageBreak")) } as React.CSSProperties}
      >
        <FormattingToolbarController
          formattingToolbar={() => (
            <FormattingToolbar>
              {toolbarItems()}
            </FormattingToolbar>
          )}
        />
        {editable && <TableHandlesController extendButton={TableExtendButton} />}
        <SuggestionMenuController
          triggerCharacter="/"
          getItems={async (query) =>
            filterSuggestionItems(byGroup([...defaultItems(), ...layoutItems(), ...studyItems()]), query)
          }
        />
        <SuggestionMenuController
          triggerCharacter="@"
          getItems={async (query) => filterSuggestionItems(pageItems(), query).slice(0, 12)}
        />
      </BlockNoteView>
      <TableRowHeights editor={editor} editable={!!editable} />
      {tablePicker && (
        <TableSizePicker anchor={tablePicker} onPick={insertTable} onClose={() => setTablePicker(null)} />
      )}
      <CopyBlockButton editor={editor} />
      <CropHost />
      {editable && !embedded && <div className="editor-tail no-print h-[24vh] cursor-text" onClick={focusEnd} />}
      {!embedded && !ephemeral && (
        <Comments
          doc={doc}
          editor={editor}
          open={!!commentsOpen}
          author={username ?? t("me")}
          editable={editable}
          onCount={onCommentCount}
          onClose={onCloseComments}
        />
      )}
    </SyncChain.Provider>
  );
});
