import {
  FileText,
  RectangleVertical,
  Bell,
  X,
  SquarePlus,
  Keyboard,
  Users,
  Cloud,
  CloudAlert,
  CloudOff,
  RefreshCw,
  CalendarCheck,
  CalendarDays,
  FileDown,
  ChevronRight,
  ChevronsLeft,
  Copy,
  CornerUpRight,
  Download,
  GraduationCap,
  Home,
  Languages,
  Layers,
  Monitor,
  Moon,
  Sun,
  MoreHorizontal,
  Paintbrush,
  Shapes,
  NotebookPen,
  Pencil,
  Plus,
  Search,
  Settings,
  Star,
  StarOff,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { download, exportBackup, importBackup } from "../data/backup";
import { duplicatePage, movePage, updatePageMeta, type PageLayout, type PageMeta, type PagePatch } from "../data/pages";
import { importFiles } from "../data/importer";
import { dailyId } from "../data/daily";
import { dayKey } from "../data/stats";
import { openDailyNote } from "./daily";
import { enableReminders } from "../reminders";
import { useT, type Key } from "../i18n";
import { fmtKeys } from "../util/platform";
import { useStore, type Route } from "../store";
import { moveManyToTrash, moveToTrash } from "./actions";
import { IconPicker } from "./IconPicker";
import { IconButton, Menu, PageIcon, type MenuItem } from "./common";
import { confirmDialog, notify } from "./dialogs";
import { AppUpdate, useUpdateMenuItems } from "./AppUpdate";
import { Pomodoro } from "./Pomodoro";
import { JoinDialog } from "./ShareDialog";

const ICON = { size: 18, strokeWidth: 1.75 } as const;
const WIDTH_KEY = "nautila.sidebarWidth";
const DEFAULT_WIDTH = 240;
const MIN_WIDTH = 180;
const MAX_WIDTH = 640;
/** Largeur bornée ; la page garde toujours au moins 320 px. */
const clampWidth = (w: number) =>
  Math.round(Math.min(Math.max(w, MIN_WIDTH), Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, innerWidth - 320))));
const ROW = "flex h-[30px] w-full items-center gap-2 rounded-md px-2 text-left font-medium text-muted hover:bg-hover";
// Un peu plus grand au doigt que le pointeur de souris.
const ROW_ACTION =
  "grid size-5 shrink-0 place-items-center rounded text-muted hover:bg-active [@media(pointer:coarse)]:size-7";

function NavItem(props: {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <button onClick={props.onClick} className={`${ROW} ${props.active ? "bg-hover text-ink" : ""}`}>
      {props.icon}
      <span className="flex-1 truncate">{props.label}</span>
      {!!props.badge && <span className="text-xs tabular-nums text-faint">{props.badge}</span>}
    </button>
  );
}

function SectionHeader({ label, children }: { label: string; children?: React.ReactNode }) {
  return (
    <div className="group mt-4 flex h-7 items-center justify-between px-2 text-xs font-medium text-faint">
      {label}
      <span className="flex gap-0.5">{children}</span>
    </div>
  );
}

async function setFavorite(page: PageMeta, favorite: boolean) {
  await updatePageMeta(page.id, { favorite });
  await useStore.getState().refreshPages();
}

async function duplicate(page: PageMeta, suffix: string) {
  const copyId = await duplicatePage(page.id, suffix);
  await useStore.getState().refreshPages();
  await useStore.getState().refreshDue();
  useStore.getState().navigate({ view: "page", id: copyId });
}

type Zone = "before" | "inside" | "after";
type Drag = {
  dragId: string | null;
  target: { id: string; zone: Zone } | null;
  start: (id: string) => void;
  over: (id: string, zone: Zone) => void;
  end: (commit: boolean) => void;
};

/**
 * Écran tactile : pas de survol, et chaque bouton prend la place d'un doigt. Les lignes de l'arbre ne
 * gardent que « … » (qui propose aussi « Ajouter à l'intérieur »), pour laisser la place aux noms.
 */
const TOUCH = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

/** Choix proposé par les boutons « + » : page libre ou feuille A4 (pensée pour l'impression et le PDF). */
const newPageItems = (t: (key: Key) => string, create: (layout: PageLayout | null) => void): MenuItem[] => [
  { icon: <FileText size={16} />, label: t("newFreePage"), onClick: () => create(null) },
  { icon: <RectangleVertical size={16} />, label: t("newSheetPage"), onClick: () => create("a4") },
];

function PageRow({
  page,
  depth,
  tree,
  open,
  onToggle,
  drag,
  selection,
}: {
  page: PageMeta;
  depth: number;
  /** Absent : ligne à plat, sans sous-pages (favoris). */
  tree?: Map<string | null, PageMeta[]>;
  open: Set<string>;
  onToggle: (id: string, force?: boolean) => void;
  drag?: Drag;
  /** Sélection multiple (Ctrl ou Maj + clic), dans l'arbre seulement. */
  selection?: { ids: Set<string>; toggle: (id: string) => void; range: (id: string) => void };
}) {
  const t = useT();
  const [renaming, setRenaming] = useState(false);
  const [iconAnchor, setIconAnchor] = useState<DOMRect | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const route = useStore((s) => s.route);
  const navigate = useStore((s) => s.navigate);
  const newPage = useStore((s) => s.newPage);
  const kids = tree?.get(page.id) ?? [];
  const active = route.view === "page" && route.id === page.id;
  const expanded = open.has(page.id);
  const zone = drag?.target?.id === page.id && drag.dragId !== page.id ? drag.target.zone : null;

  const rename = async (title: string) => {
    setRenaming(false);
    if (title === page.title) return;
    await updatePageMeta(page.id, { title });
    await useStore.getState().refreshPages();
  };

  const saveIcon = async (patch: PagePatch) => {
    await updatePageMeta(page.id, patch);
    await useStore.getState().refreshPages();
  };

  /** Nouvelle matière dans un semestre, nouvelle page dans une autre page (dépliée pour la montrer). */
  const addCourse = async () => {
    onToggle(page.id, true);
    await newPage({ parentId: page.id, kind: "course" });
  };
  const addNote = (layout: PageLayout | null) => {
    onToggle(page.id, true);
    void newPage({ parentId: page.id, kind: "note", layout });
  };
  return (
    <>
      <div
        ref={rowRef}
        data-page-id={page.id}
        draggable={!!drag && !renaming}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", page.title);
          drag?.start(page.id);
        }}
        onDragOver={(e) => {
          if (!drag?.dragId) return;
          e.preventDefault();
          const box = e.currentTarget.getBoundingClientRect();
          const y = (e.clientY - box.top) / box.height;
          drag.over(page.id, y < 0.25 ? "before" : y > 0.75 ? "after" : "inside");
        }}
        onDrop={(e) => {
          e.preventDefault();
          drag?.end(true);
        }}
        onDragEnd={() => drag?.end(false)}
        className={`group relative flex h-[30px] items-center rounded-md pr-1.5 font-medium hover:bg-hover [@media(pointer:coarse)]:h-9 ${
          selection?.ids.has(page.id) ? "bg-accent/15 text-ink" : active ? "bg-hover text-ink" : "text-muted"
        } ${zone === "inside" ? "bg-accent/15" : ""} ${drag?.dragId === page.id ? "opacity-40" : ""}`}
        style={{ paddingLeft: 6 + depth * 12 }}
      >
        {(zone === "before" || zone === "after") && (
          <span
            className={`pointer-events-none absolute right-0 h-0.5 rounded bg-accent ${zone === "before" ? "-top-px" : "-bottom-px"}`}
            style={{ left: 6 + depth * 12 }}
          />
        )}
        {tree && (
          <button
            aria-label={expanded ? t("collapsePage") : t("expandPage")}
            aria-expanded={expanded}
            onClick={() => onToggle(page.id)}
            className={`${ROW_ACTION} mr-0.5 ${kids.length ? "" : "invisible"}`}
          >
            <ChevronRight size={14} className={`transition-transform ${expanded ? "rotate-90" : ""}`} />
          </button>
        )}
        {renaming ? (
          <span className="flex h-full min-w-0 flex-1 items-center gap-2">
            <PageIcon page={page} />
            <input
              autoFocus
              defaultValue={page.title}
              aria-label={t("rename")}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => rename(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") setRenaming(false);
              }}
              className="h-6 min-w-0 flex-1 rounded bg-bg px-1 text-ink shadow-[0_0_0_1px_var(--color-accent)]"
            />
          </span>
        ) : (
          <>
            <button
              aria-label={t("changeIcon")}
              title={t("changeIcon")}
              onClick={(e) => {
                e.stopPropagation();
                if (rowRef.current) setIconAnchor(e.currentTarget.getBoundingClientRect());
              }}
              className="group/icon relative -ml-0.5 mr-1.5 grid size-[22px] shrink-0 place-items-center rounded hover:bg-active"
            >
              <PageIcon page={page} />
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0 grid place-items-center rounded bg-bg/60 text-muted opacity-0 transition-opacity group-hover/icon:opacity-100 group-focus-visible/icon:opacity-100"
              >
                <Plus size={13} strokeWidth={2} />
              </span>
            </button>
            <button
              onClick={(e) => {
                if (selection && e.shiftKey) selection.range(page.id);
                else if (selection && (e.ctrlKey || e.metaKey)) selection.toggle(page.id);
                else navigate({ view: "page", id: page.id });
              }}
              onAuxClick={(e) => e.button === 1 && useStore.getState().openTab({ view: "page", id: page.id })}
              onDoubleClick={() => setRenaming(true)}
              data-page-link
              className="flex h-full min-w-0 flex-1 items-center gap-2 text-left"
            >
              <span className="truncate">{page.title || t("untitled")}</span>
            </button>
          </>
        )}
        <span className="flex max-w-0 gap-0.5 overflow-hidden group-focus-within:max-w-16 group-hover:max-w-16 [@media(hover:none)]:max-w-16 [@media(pointer:coarse)]:max-w-7">
          <Menu
            label={t("more")}
            className={ROW_ACTION}
            trigger={<MoreHorizontal size={14} />}
            items={[
              ...(TOUCH && tree
                ? [
                    { note: t("addInside") },
                    ...(page.kind === "semester"
                      ? [{ icon: <Plus size={16} />, label: t("newCourse"), onClick: () => void addCourse() }]
                      : newPageItems(t, addNote)),
                    "separator" as const,
                  ]
                : []),
              {
                icon: <SquarePlus size={16} />,
                label: t("openInTab"),
                onClick: () => useStore.getState().openTab({ view: "page", id: page.id }),
              },
              page.favorite
                ? { icon: <StarOff size={16} />, label: t("removeFavorite"), onClick: () => setFavorite(page, false) }
                : { icon: <Star size={16} />, label: t("addFavorite"), onClick: () => setFavorite(page, true) },
              { icon: <Pencil size={16} />, label: t("rename"), onClick: () => setRenaming(true) },
              {
                icon: <Shapes size={16} />,
                label: t("changeIcon"),
                onClick: () => rowRef.current && setIconAnchor(rowRef.current.getBoundingClientRect()),
              },
              { icon: <Copy size={16} />, label: t("duplicate"), onClick: () => duplicate(page, t("copySuffix")) },
              {
                icon: <CornerUpRight size={16} />,
                label: t("moveTo"),
                onClick: () => useStore.setState({ moveIds: [page.id] }),
              },
              "separator",
              { icon: <Trash2 size={16} />, label: t("moveToTrash"), onClick: () => moveToTrash(page) },
            ]}
          />
          {tree &&
            (page.kind === "semester" ? (
              <button
                title={t("newCourse")}
                aria-label={t("addInside")}
                onClick={() => void addCourse()}
                className={`${ROW_ACTION} [@media(pointer:coarse)]:hidden`}
              >
                <Plus size={14} />
              </button>
            ) : (
              <Menu
                label={t("addInside")}
                className={`${ROW_ACTION} [@media(pointer:coarse)]:hidden`}
                trigger={<Plus size={14} />}
                items={newPageItems(t, addNote)}
              />
            ))}
        </span>
      </div>
      {iconAnchor && (
        <IconPicker anchor={iconAnchor} page={page} onClose={() => setIconAnchor(null)} onChange={saveIcon} />
      )}
      {expanded && kids.length > 0 && (
        // Sous-pages dépliées : elles glissent en place.
        <div className="nt-expand">
          {kids.map((k) => (
            <PageRow
              key={k.id}
              page={k}
              depth={depth + 1}
              tree={tree}
              open={open}
              onToggle={onToggle}
              drag={drag}
              selection={selection}
            />
          ))}
        </div>
      )}
    </>
  );
}

export function Sidebar() {
  const t = useT();
  const route = useStore((s) => s.route);
  const pages = useStore((s) => s.pages);
  const dueCount = useStore((s) => s.dueCount);
  const theme = useStore((s) => s.theme);
  const lang = useStore((s) => s.lang);
  const sidebarOpen = useStore((s) => s.sidebarOpen);
  const sync = useStore((s) => s.sync);
  const moveCount = useStore((s) => s.moveCount);
  const navigate = useStore((s) => s.navigate);
  const newPage = useStore((s) => s.newPage);
  const setTheme = useStore((s) => s.setTheme);
  const setLang = useStore((s) => s.setLang);
  const setSearchOpen = useStore((s) => s.setSearchOpen);
  const setSidebarOpen = useStore((s) => s.setSidebarOpen);
  // L'état déplié de l'arbre est mémorisé d'une session à l'autre.
  const [open, setOpen] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("nautila.tree") ?? "[]"));
    } catch {
      return new Set();
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("nautila.tree", JSON.stringify([...open]));
    } catch {
      /* préférence non mémorisée, sans gravité */
    }
  }, [open]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [joinOpen, setJoinOpen] = useState(false);

  const tree = useMemo(() => {
    const map = new Map<string | null, PageMeta[]>();
    const ids = new Set(pages.map((p) => p.id));
    const databases = new Set(pages.filter((p) => p.kind === "database").map((p) => p.id));
    for (const p of pages) {
      // Les lignes d'une base de données se consultent dans la base, pas dans l'arbre.
      if (p.parent_id && databases.has(p.parent_id)) continue;
      const parent = p.parent_id && ids.has(p.parent_id) ? p.parent_id : null;
      map.set(parent, [...(map.get(parent) ?? []), p]);
    }
    return map;
  }, [pages]);

  // Déplie les ancêtres de la page affichée.
  const currentId = route.view === "page" ? route.id : null;
  useEffect(() => {
    if (!currentId) return;
    const byId = new Map(pages.map((p) => [p.id, p]));
    setOpen((prev) => {
      const next = new Set(prev);
      for (let p = byId.get(currentId)?.parent_id; p; p = byId.get(p)?.parent_id) next.add(p);
      return next.size === prev.size ? prev : next;
    });
  }, [currentId, pages]);

  const toggle = (id: string, force?: boolean) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (force ?? !next.has(id)) next.add(id);
      else next.delete(id);
      return next;
    });

  const [dragId, setDragId] = useState<string | null>(null);
  const [target, setTarget] = useState<Drag["target"]>(null);
  const drag: Drag = {
    dragId,
    target,
    start: setDragId,
    over: (id, zone) => (target?.id !== id || target.zone !== zone) && setTarget({ id, zone }),
    end: async (commit) => {
      setDragId(null);
      setTarget(null);
      if (!commit || !dragId || !target || target.id === dragId) return;
      const dest = pages.find((p) => p.id === target.id);
      if (!dest) return;
      if (target.zone === "inside") {
        if (await movePage(dragId, dest.id)) toggle(dest.id, true);
      } else {
        // Position à mi-chemin entre la cible et sa voisine, du côté choisi.
        const siblings = (tree.get(dest.parent_id) ?? []).filter((p) => p.id !== dragId);
        const i = siblings.findIndex((p) => p.id === dest.id);
        const other = siblings[target.zone === "before" ? i - 1 : i + 1];
        const position = other
          ? (other.position + dest.position) / 2
          : dest.position + (target.zone === "before" ? -1 : 1);
        await movePage(dragId, dest.parent_id, position);
      }
      await useStore.getState().refreshPages();
    },
  };

  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Pages visibles dans l'arbre, dans l'ordre d'affichage : sert à la sélection d'une plage (Maj + clic).
  const visibleIds = useMemo(() => {
    const out: string[] = [];
    const walk = (list: PageMeta[]) => {
      for (const p of list) {
        out.push(p.id);
        if (open.has(p.id)) walk(tree.get(p.id) ?? []);
      }
    };
    walk(tree.get(null) ?? []);
    return out;
  }, [tree, open]);
  const anchor = useRef<string | null>(null);
  const selection = {
    ids: selected,
    toggle: (id: string) => {
      anchor.current = id;
      setSelected((prev) => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
      });
    },
    range: (id: string) => {
      const from = anchor.current ? visibleIds.indexOf(anchor.current) : -1;
      const to = visibleIds.indexOf(id);
      // Sans point de départ (ou s'il est replié), Maj + clic équivaut à Ctrl + clic.
      if (from < 0 || to < 0) return selection.toggle(id);
      const [a, b] = from < to ? [from, to] : [to, from];
      setSelected((prev) => new Set([...prev, ...visibleIds.slice(a, b + 1)]));
    },
  };
  // Une fois les pages déplacées, la sélection multiple est vidée.
  useEffect(() => {
    if (moveCount > 0) setSelected(new Set());
  }, [moveCount]);
  // Une page supprimée ou déplacée ailleurs sort de la sélection.
  const chosen = pages.filter((p) => selected.has(p.id));
  const trashSelected = async () => {
    const list = chosen;
    setSelected(new Set());
    await moveManyToTrash(list);
  };

  /**
   * Touche Suppr (ou ⌘⌫ sur Mac) dans l'arbre : met à la corbeille la sélection, sinon la page dont la
   * ligne a le focus (celle qu'on vient de cliquer). Le focus passe ensuite à la ligne voisine.
   */
  const onTreeKey = async (e: React.KeyboardEvent<HTMLDivElement>) => {
    const del = e.key === "Delete" || (e.key === "Backspace" && e.metaKey);
    if (!del || e.defaultPrevented) return;
    const el = e.target as HTMLElement;
    if (el.closest("input, textarea, [contenteditable=true]")) return;
    const row = el.closest<HTMLElement>("[data-page-id]");
    const targets = chosen.length > 0 ? chosen : pages.filter((p) => p.id === row?.dataset.pageId);
    if (targets.length === 0) return;
    e.preventDefault();
    const container = e.currentTarget;
    const rows = [...container.querySelectorAll<HTMLElement>("[data-page-id]")];
    const gone = new Set(targets.map((p) => p.id));
    const at = row ? rows.indexOf(row) : -1;
    const next =
      rows.slice(at + 1).find((r) => !gone.has(r.dataset.pageId!)) ??
      rows
        .slice(0, Math.max(at, 0))
        .reverse()
        .find((r) => !gone.has(r.dataset.pageId!));
    const nextId = next?.dataset.pageId;
    if (chosen.length > 0) await trashSelected();
    else await moveToTrash(targets[0]);
    if (nextId)
      requestAnimationFrame(() =>
        container.querySelector<HTMLElement>(`[data-page-id="${CSS.escape(nextId)}"] [data-page-link]`)?.focus(),
      );
  };

  // Largeur de la barre latérale, réglable à la souris (poignée sur le bord droit) et mémorisée.
  const [width, setWidth] = useState(() => {
    try {
      return clampWidth(Number(localStorage.getItem(WIDTH_KEY)) || DEFAULT_WIDTH);
    } catch {
      return DEFAULT_WIDTH;
    }
  });
  const [resizing, setResizing] = useState(false);
  useEffect(() => {
    if (resizing) return;
    try {
      localStorage.setItem(WIDTH_KEY, String(width));
    } catch {
      /* préférence non mémorisée, sans gravité */
    }
  }, [width, resizing]);
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startWidth = width;
    setResizing(true);
    document.body.classList.add("resizing-sidebar");
    const move = (ev: PointerEvent) => setWidth(clampWidth(startWidth + ev.clientX - startX));
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.classList.remove("resizing-sidebar");
      setResizing(false);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  const go = (r: Route) => () => navigate(r);
  const roots = tree.get(null) ?? [];
  const favorites = pages.filter((p) => p.favorite);

  const mdInput = useRef<HTMLInputElement>(null);
  const onImportMarkdown = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    const { open, failed } = await importFiles(files);
    await useStore.getState().refreshPages();
    if (failed.length > 0) notify(`${t("importFailedFile")} ${failed.join(", ")}`);
    if (open) navigate({ view: "page", id: open });
  };

  const onImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !(await confirmDialog({ message: t("confirmImport"), confirmLabel: t("importBackup"), danger: true })))
      return;
    try {
      await importBackup(await file.text());
    } catch {
      notify(t("importFailed"));
    }
    await useStore.getState().refreshPages();
    await useStore.getState().refreshDue();
    navigate({ view: "home" });
  };

  return (
    <>
      {sidebarOpen && (
        <div className="nt-fade fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}
      <aside
        // Fermée, elle n'est que décalée hors écran : inert la retire du clavier et des lecteurs d'écran.
        inert={!sidebarOpen}
        aria-hidden={!sidebarOpen}
        aria-label="Nautila"
        style={{ "--side-w": `${width}px` } as React.CSSProperties}
        className={`group/side fixed inset-y-0 left-0 z-40 flex w-(--side-w) max-w-[85vw] shrink-0 flex-col max-md:w-[min(calc(100vw-3rem),26rem)] max-md:max-w-none bg-panel shadow-[inset_-1px_0_0_var(--color-line)] duration-200 md:relative md:max-w-none ${
          resizing ? "transition-none" : "transition-[translate,margin]"
        } ${sidebarOpen ? "" : "-translate-x-full md:-ml-(--side-w)"}`}
      >
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("resizeSidebar")}
          aria-valuenow={width}
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={MAX_WIDTH}
          title={t("resizeSidebar")}
          tabIndex={0}
          onPointerDown={startResize}
          onDoubleClick={() => setWidth(DEFAULT_WIDTH)}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 40 : 10;
            if (e.key === "ArrowLeft") setWidth((w) => clampWidth(w - step));
            else if (e.key === "ArrowRight") setWidth((w) => clampWidth(w + step));
            else return;
            e.preventDefault();
          }}
          className={`group/handle absolute inset-y-0 -right-1.5 z-10 w-3 cursor-col-resize touch-none max-md:hidden ${
            resizing ? "is-resizing" : ""
          }`}
        >
          <span className="pointer-events-none absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-accent opacity-0 transition-opacity group-hover/handle:opacity-60 group-focus-visible/handle:opacity-100 group-[.is-resizing]/handle:opacity-100" />
        </div>
        <div className="flex h-11 items-center gap-2 px-3">
          <img src="/icon.svg" alt="" className="size-5 rounded" />
          <span className="flex-1 truncate font-semibold">Nautila</span>
          <IconButton
            label={t("syncTitle")}
            onClick={() => useStore.setState({ syncOpen: true })}
            className={`size-6 ${sync.status === "error" ? "text-danger" : ""}`}
          >
            {sync.status === "off" ? (
              <CloudOff size={16} strokeWidth={1.75} className="text-faint" />
            ) : sync.status === "syncing" ? (
              <RefreshCw size={15} strokeWidth={1.75} className="animate-spin" />
            ) : sync.status === "error" ? (
              <CloudAlert size={16} strokeWidth={1.75} />
            ) : (
              <Cloud size={16} strokeWidth={1.75} />
            )}
          </IconButton>
          <IconButton
            label={t("closeSidebar")}
            onClick={() => setSidebarOpen(false)}
            className="size-6 opacity-0 focus:opacity-100 group-hover/side:opacity-100 max-md:opacity-100"
          >
            <ChevronsLeft size={18} strokeWidth={1.75} />
          </IconButton>
        </div>

        <nav className="px-1.5">
          <button onClick={() => setSearchOpen(true)} className={ROW}>
            <Search {...ICON} />
            <span className="flex-1">{t("search")}</span>
            <kbd className="font-sans text-xs text-faint">{fmtKeys("{mod} K", lang)}</kbd>
          </button>
          <NavItem
            icon={<Home {...ICON} />}
            label={t("home")}
            active={route.view === "home"}
            onClick={go({ view: "home" })}
          />
          <NavItem
            icon={<Layers {...ICON} />}
            label={t("review")}
            badge={dueCount}
            active={route.view === "review"}
            onClick={go({ view: "review" })}
          />
          <NavItem
            icon={<CalendarCheck {...ICON} />}
            label={t("tasks")}
            active={route.view === "tasks"}
            onClick={go({ view: "tasks" })}
          />
          <NavItem
            icon={<CalendarDays {...ICON} />}
            label={t("timetable")}
            active={route.view === "timetable"}
            onClick={go({ view: "timetable" })}
          />
          <NavItem
            icon={<NotebookPen {...ICON} />}
            label={t("dailyNote")}
            active={route.view === "page" && route.id === dailyId(dayKey(Date.now()))}
            onClick={() => void openDailyNote()}
          />
        </nav>

        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-4" onKeyDown={onTreeKey}>
          {favorites.length > 0 && (
            <>
              <SectionHeader label={t("favorites")} />
              {favorites.map((p) => (
                <PageRow key={p.id} page={p} depth={0} open={open} onToggle={toggle} />
              ))}
            </>
          )}

          <SectionHeader label={t("pages")}>
            <button
              title={t("newSemester")}
              aria-label={t("newSemester")}
              onClick={() => newPage({ kind: "semester" })}
              className={ROW_ACTION}
            >
              <GraduationCap size={14} />
            </button>
            <Menu
              label={t("newPage")}
              className={ROW_ACTION}
              trigger={<Plus size={14} />}
              items={newPageItems(t, (layout) => void newPage({ layout }))}
            />
          </SectionHeader>
          {roots.length === 0 && <p className="px-2 py-1 text-[13px] leading-5 text-faint">{t("emptyTree")}</p>}
          {roots.map((p) => (
            <PageRow
              key={p.id}
              page={p}
              depth={0}
              tree={tree}
              open={open}
              onToggle={toggle}
              drag={drag}
              selection={selection}
            />
          ))}
        </div>

        {chosen.length > 0 && (
          <div className="mx-1.5 mb-1 flex h-9 items-center gap-0.5 rounded-md bg-pop px-2 shadow-pop">
            <span className="flex-1 truncate font-medium">
              {chosen.length} {t("selected")}
            </span>
            <IconButton label={t("moveTo")} onClick={() => useStore.setState({ moveIds: chosen.map((p) => p.id) })}>
              <CornerUpRight size={15} />
            </IconButton>
            <IconButton label={t("moveToTrash")} onClick={trashSelected}>
              <Trash2 size={15} />
            </IconButton>
            <IconButton label={t("clearSelection")} onClick={() => setSelected(new Set())}>
              <X size={15} />
            </IconButton>
          </div>
        )}
        <div className="px-1.5 pb-2 pt-1 shadow-[inset_0_1px_0_var(--color-line)]">
          <AppUpdate />
          <Pomodoro />
          <Menu
            label={t("settingsMenu")}
            className={ROW}
            trigger={
              <>
                <Settings {...ICON} />
                <span className="flex-1 truncate">{t("settingsMenu")}</span>
              </>
            }
            items={[
              {
                icon: theme === "dark" ? <Moon size={16} /> : theme === "light" ? <Sun size={16} /> : <Monitor size={16} />,
                label: t("theme"),
                value: t(theme === "dark" ? "themeDarkShort" : theme === "light" ? "themeLightShort" : "themeSystemShort"),
                items: [
                  { icon: <Monitor size={16} />, label: t("themeSystem"), checked: theme === "system", onClick: () => setTheme("system") },
                  { icon: <Sun size={16} />, label: t("themeLight"), checked: theme === "light", onClick: () => setTheme("light") },
                  { icon: <Moon size={16} />, label: t("themeDark"), checked: theme === "dark", onClick: () => setTheme("dark") },
                ],
              },
              {
                icon: <Languages size={16} />,
                label: t("switchLang"),
                onClick: () => setLang(lang === "fr" ? "en" : "fr"),
              },
              "separator",
              {
                icon: <Paintbrush size={16} />,
                label: t("textStyles"),
                onClick: () => useStore.setState({ stylesOpen: true }),
              },
              { icon: <Users size={16} />, label: t("joinShared"), onClick: () => setJoinOpen(true) },
              {
                icon: <Download size={16} />,
                label: t("dataMenu"),
                items: [
                  {
                    icon: <Download size={16} />,
                    label: t("exportBackup"),
                    onClick: async () =>
                      download(
                        `nautila-${new Date().toISOString().slice(0, 10)}.json`,
                        await exportBackup(),
                        "application/json",
                      ),
                  },
                  { icon: <Upload size={16} />, label: t("importBackup"), onClick: () => fileInput.current?.click() },
                  "separator",
                  { icon: <FileDown size={16} />, label: t("importDocs"), onClick: () => mdInput.current?.click() },
                ],
              },
              "separator",
              {
                icon: <Keyboard size={16} />,
                label: t("shortcuts"),
                onClick: () => useStore.setState({ shortcutsOpen: true }),
              },
              {
                icon: <Bell size={16} />,
                label: t("enableReminders"),
                onClick: async () => notify(t((await enableReminders()) ? "remindersOn" : "remindersBlocked")),
              },
              ...useUpdateMenuItems(t),
            ]}
          />
          <NavItem
            icon={<Trash2 {...ICON} />}
            label={t("trash")}
            active={route.view === "trash"}
            onClick={go({ view: "trash" })}
          />
          <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={onImport} />
          <input
            ref={mdInput}
            type="file"
            accept=".md,.markdown,.txt,.docx,.zip,.pdf,text/markdown,text/plain,application/pdf"
            multiple
            hidden
            onChange={onImportMarkdown}
          />
        </div>
      </aside>
      {joinOpen && <JoinDialog onClose={() => setJoinOpen(false)} />}
    </>
  );
}
