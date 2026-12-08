import { createExtension } from "@blocknote/core";
import { Plugin } from "@tiptap/pm/state";
import { yUndoPluginKey } from "y-prosemirror";
import type { UndoManager } from "yjs";

/**
 * Annuler (Ctrl Z) reste branché sur le document. Le greffon d'annulation de y-prosemirror détruit
 * son gestionnaire quand les vues de l'éditeur sont recréées (éditeur démonté puis remonté, par
 * exemple par le double montage de React en développement), mais continue de s'en servir : plus
 * rien n'était alors enregistré. Le gestionnaire est rebranché à chaque création de la vue.
 */
export const undoRevive = createExtension({
  key: "undoRevive",
  prosemirrorPlugins: [
    new Plugin({
      view: (view) => {
        // Après la création de toutes les vues (celle du greffon d'annulation comprise).
        queueMicrotask(() => {
          if (view.isDestroyed) return;
          const um = yUndoPluginKey.getState(view.state)?.undoManager as
            | (UndoManager & { afterTransactionHandler: (tr: unknown) => void })
            | undefined;
          if (!um) return;
          um.doc.off("afterTransaction", um.afterTransactionHandler);
          um.doc.on("afterTransaction", um.afterTransactionHandler);
          um.trackedOrigins.add(um);
        });
        return {};
      },
    }),
  ],
});

type WithView = { prosemirrorView?: { state: Parameters<typeof yUndoPluginKey.getState>[0] } };
const undoManagerOf = (editor: WithView) =>
  editor.prosemirrorView
    ? (yUndoPluginKey.getState(editor.prosemirrorView.state)?.undoManager as UndoManager | undefined)
    : undefined;

/** Contenu posé à l'ouverture (page importée ou créée par une IA) : ce n'est pas une modification à annuler. */
export const forgetHistory = (editor: WithView) => undoManagerOf(editor)?.clear();

/** Modification à part dans l'historique (Ctrl Z l'annule seule, sans la saisie qui précède ou qui suit). */
export const separateHistory = (editor: WithView) => undoManagerOf(editor)?.stopCapturing();
