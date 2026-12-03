import { useBlockNoteEditor, useComponentsContext, useEditorState } from "@blocknote/react";
import { Crop, PanelLeft, PanelRight, RotateCcw, RotateCw } from "lucide-react";
import { useRef, useState } from "react";
import { create } from "zustand";
import { useT } from "../i18n";
import { notify, Modal } from "../views/dialogs";
import { cleanCrop, cropImage, rotateImage, type CropBox } from "./imageEdit";
import type { NautilaEditor } from "./schema";

/** Habillage : l'image flotte à gauche ou à droite, le texte qui suit l'entoure. */
export type ImageFloat = "" | "left" | "right";

type ImageBlock = { id: string; type: string; props: { url: string; name: string; float?: string } };

/** Bloc image seul sélectionné (et modifiable), sinon undefined. */
function useSelectedImage(): ImageBlock | undefined {
  const editor = useBlockNoteEditor();
  return useEditorState({
    editor,
    selector: ({ editor }) => {
      if (!editor.isEditable) return undefined;
      const blocks = editor.getSelection()?.blocks || [editor.getTextCursorPosition().block];
      const block = blocks.length === 1 ? (blocks[0] as unknown as ImageBlock) : undefined;
      return block?.type === "image" && block.props.url ? block : undefined;
    },
  });
}

/** Rognage en cours : la fenêtre vit hors de la barre d'outils, qui se ferme quand l'éditeur perd le focus. */
const useCropRequest = create<{ block: ImageBlock; src: string; editor: NautilaEditor } | null>(() => null);
let busy = false;

/** Enregistre la nouvelle image et la met à la place de l'ancienne (une seule étape à annuler). */
async function replaceImage(
  editor: NautilaEditor,
  target: ImageBlock,
  make: (src: string) => Promise<File>,
  failed: string,
) {
  if (busy || !editor.uploadFile) return;
  busy = true;
  try {
    const src = editor.resolveFileUrl ? await editor.resolveFileUrl(target.props.url) : target.props.url;
    const url = await editor.uploadFile(await make(src), target.id);
    if (typeof url === "string") editor.updateBlock(target.id, { props: { url } } as never);
  } catch {
    notify(failed);
  } finally {
    busy = false;
  }
}

/** Fenêtre de rognage, montée une fois par éditeur. */
export function CropHost() {
  const t = useT();
  const request = useCropRequest();
  if (!request) return null;
  const close = () => useCropRequest.setState(null, true);
  return (
    <CropDialog
      src={request.src}
      onClose={close}
      onCrop={(box) => {
        close();
        void replaceImage(request.editor, request.block, (src) => cropImage(src, box, request.block.props.name), t("imageEditFailed"));
      }}
    />
  );
}

/**
 * Boutons ajoutés à la barre d'outils d'une image : tourner, rogner, habillage à gauche ou à droite.
 * Rotation et rognage produisent une nouvelle image (voir imageEdit.ts).
 */
export function ImageToolbarButtons() {
  const t = useT();
  const editor = useBlockNoteEditor() as unknown as NautilaEditor;
  const Components = useComponentsContext()!;
  const block = useSelectedImage();
  if (!block) return null;

  const run = (make: (src: string) => Promise<File>) => void replaceImage(editor, block, make, t("imageEditFailed"));
  const float = (value: ImageFloat) =>
    editor.updateBlock(block.id, { props: { float: block.props.float === value ? "" : value } } as never);

  return (
    <>
      <Components.FormattingToolbar.Button
        className="bn-button"
        label={t("imageRotateLeft")}
        mainTooltip={t("imageRotateLeft")}
        icon={<RotateCcw size={16} />}
        onClick={() => run((src) => rotateImage(src, -1, block.props.name))}
      />
      <Components.FormattingToolbar.Button
        className="bn-button"
        label={t("imageRotateRight")}
        mainTooltip={t("imageRotateRight")}
        icon={<RotateCw size={16} />}
        onClick={() => run((src) => rotateImage(src, 1, block.props.name))}
      />
      <Components.FormattingToolbar.Button
        className="bn-button"
        label={t("imageCrop")}
        mainTooltip={t("imageCrop")}
        icon={<Crop size={16} />}
        onClick={async () => {
          const src = editor.resolveFileUrl ? await editor.resolveFileUrl(block.props.url) : block.props.url;
          useCropRequest.setState({ block, src, editor }, true);
        }}
      />
      <Components.FormattingToolbar.Button
        className="bn-button"
        label={t("imageWrapLeft")}
        mainTooltip={t("imageWrapLeft")}
        icon={<PanelLeft size={16} />}
        isSelected={block.props.float === "left"}
        onClick={() => float("left")}
      />
      <Components.FormattingToolbar.Button
        className="bn-button"
        label={t("imageWrapRight")}
        mainTooltip={t("imageWrapRight")}
        icon={<PanelRight size={16} />}
        isSelected={block.props.float === "right"}
        onClick={() => float("right")}
      />
    </>
  );
}

type Drag = { mode: "move" | "nw" | "ne" | "sw" | "se"; x: number; y: number; start: CropBox };

/** Choix de la zone gardée : cadre déplaçable, coins pour le redimensionner. */
function CropDialog({ src, onClose, onCrop }: { src: string; onClose: () => void; onCrop: (box: CropBox) => void }) {
  const t = useT();
  const [box, setBox] = useState<CropBox>({ x: 0.05, y: 0.05, width: 0.9, height: 0.9 });
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const el = frame.current;
    if (!d || !el) return;
    const r = el.getBoundingClientRect();
    const dx = (e.clientX - d.x) / r.width;
    const dy = (e.clientY - d.y) / r.height;
    const s = d.start;
    let next: CropBox;
    if (d.mode === "move")
      next = {
        ...s,
        x: Math.min(1 - s.width, Math.max(0, s.x + dx)),
        y: Math.min(1 - s.height, Math.max(0, s.y + dy)),
      };
    else {
      let { x, y } = s;
      let right = s.x + s.width;
      let bottom = s.y + s.height;
      if (d.mode.includes("w")) x = Math.min(right - 0.02, Math.max(0, s.x + dx));
      if (d.mode.includes("e")) right = Math.max(x + 0.02, Math.min(1, right + dx));
      if (d.mode.includes("n")) y = Math.min(bottom - 0.02, Math.max(0, s.y + dy));
      if (d.mode.includes("s")) bottom = Math.max(y + 0.02, Math.min(1, bottom + dy));
      next = { x, y, width: right - x, height: bottom - y };
    }
    setBox(cleanCrop(next));
  };
  const start = (mode: Drag["mode"]) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    frame.current?.setPointerCapture(e.pointerId);
    drag.current = { mode, x: e.clientX, y: e.clientY, start: box };
  };
  const pct = (v: number) => `${v * 100}%`;

  return (
    <Modal label={t("imageCrop")} onClose={onClose} position="center" className="w-[min(760px,100%)] p-4">
      <p className="mb-3 text-base font-semibold">{t("imageCrop")}</p>
      <div className="grid place-items-center rounded-md bg-panel p-3">
        <div
          ref={frame}
          className="relative touch-none select-none"
          onPointerMove={onMove}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
        >
          <img src={src} alt="" draggable={false} className="block max-h-[60vh] max-w-full" />
          {/* Voile sur ce qui sera retiré */}
          <div
            className="pointer-events-none absolute inset-0 bg-black/45"
            style={{
              clipPath: `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 ${pct(box.y)}, ${pct(box.x)} ${pct(box.y)}, ${pct(box.x)} ${pct(box.y + box.height)}, ${pct(box.x + box.width)} ${pct(box.y + box.height)}, ${pct(box.x + box.width)} ${pct(box.y)}, 0 ${pct(box.y)})`,
            }}
          />
          <div
            role="presentation"
            onPointerDown={start("move")}
            className="absolute cursor-move outline-2 outline-white [box-shadow:0_0_0_1px_rgba(0,0,0,0.4)]"
            style={{ left: pct(box.x), top: pct(box.y), width: pct(box.width), height: pct(box.height) }}
          >
            {(["nw", "ne", "sw", "se"] as const).map((corner) => (
              <span
                key={corner}
                onPointerDown={start(corner)}
                className={`absolute size-4 rounded-sm border-2 border-white bg-accent ${
                  corner[0] === "n" ? "-top-2" : "-bottom-2"
                } ${corner[1] === "w" ? "-left-2" : "-right-2"} ${
                  corner === "nw" || corner === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize"
                }`}
              />
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <button onClick={onClose} className="h-8 rounded-md px-3 hover:bg-hover">
          {t("cancel")}
        </button>
        <button
          autoFocus
          onClick={() => onCrop(box)}
          className="h-8 rounded-md bg-accent px-3 font-medium text-white hover:brightness-95"
        >
          {t("imageCropApply")}
        </button>
      </div>
    </Modal>
  );
}
