/**
 * @file ViewTabs.tsx
 * @description The row of view tabs in the base's title row: each saved view with its type glyph, the active one on a neutral chip (coral is for actions and selection), "+" to add a view, double click (or the context menu, which also duplicates, locks and deletes a view when there is more than one) to rename, and drag (or Alt+← / → on a focused tab) to reorder. There is no loose remove button next to the tabs.
 * Used by: the base view.
 */
import { useState } from "react";
import { CalendarDays, ChartColumn, ChartGantt, ClipboardList, CopyPlus, Grid3x3, Kanban, LayoutDashboard, LayoutGrid, Lock, Pencil, Plus, Table2, Trash2 } from "@/items/icons/lucide";
import { FloatingPanel } from "@/items/ui/FloatingPanel";
import { anchorOf, type PanelAnchor } from "@/items/ui/anchor";
import { MenuList } from "@/items/ui/MenuList";
import type { BaseDoc, ViewType } from "@/items/bases/types";

const GLYPHS = {
  grid: Table2,
  kanban: Kanban,
  gallery: LayoutGrid,
  calendar: CalendarDays,
  timeline: ChartGantt,
  form: ClipboardList,
  chart: ChartColumn,
  dashboard: LayoutDashboard,
  pivot: Grid3x3,
} as const;

/** The views a person can add, in the order of the menu. */
const ADDABLE_VIEWS: { type: ViewType; label: string }[] = [
  { type: "grid", label: "Grid" },
  { type: "kanban", label: "Kanban" },
  { type: "gallery", label: "Gallery" },
  { type: "calendar", label: "Calendar" },
  { type: "timeline", label: "Timeline" },
  { type: "form", label: "Form" },
  { type: "chart", label: "Chart" },
  { type: "dashboard", label: "Dashboard" },
  { type: "pivot", label: "Pivot" },
];

interface Props {
  doc: BaseDoc;
  activeId: string;
  readOnly: boolean;
  onSelect: (id: string) => void;
  onAdd: (type: ViewType) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  /** Locks or unlocks a view: a locked view's filter, sorts, groups and layout stay as they are. */
  onLock: (id: string, locked: boolean) => void;
  /** Copies a view with its settings, next to it. */
  onDuplicate: (id: string) => void;
  /** Moves a view's tab to a position in the tab order. */
  onMove: (id: string, toIndex: number) => void;
}

const TAB_DRAG = "application/x-drift-base-view";

export function ViewTabs({
  doc,
  activeId,
  readOnly,
  onSelect,
  onAdd,
  onRename,
  onDelete,
  onLock,
  onDuplicate,
  onMove,
}: Props) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [menu, setMenu] = useState<PanelAnchor | null>(null);
  // Right click (or the Menu key) on a tab: rename it, or delete it while it is not the only view.
  const [tabMenu, setTabMenu] = useState<{ id: string; anchor: PanelAnchor } | null>(null);
  return (
    <div
      className="flex items-center gap-1 overflow-x-auto"
      data-testid="view-tabs"
    >
      <div
        role="tablist"
        aria-label="Views"
        // Drawn as a segmented control (design README: a --paper-3 track, the active segment raised on --paper with the
        // pill shadow), so the views read as tabs and the open one stands out. In dark the paper steps run the other way
        // (--paper is the darkest), so the track sinks to --paper-2 and the open tab rises to --active.
        className="flex items-center gap-0.5 rounded-2xl bg-[var(--paper-3)] p-[3px] dark:bg-[var(--paper-2)]"
      >
        {doc.viewOrder.map((id, index) => {
          const view = doc.views[id];
          if (!view) return null;
          const active = id === activeId;
          return (
            <div
              key={id}
              role="presentation"
              draggable={!readOnly && renaming !== id}
              onDragStart={(e) => {
                e.dataTransfer.setData(TAB_DRAG, id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(TAB_DRAG)) return;
                e.preventDefault();
                setDropAt(index);
              }}
              onDragLeave={() => setDropAt(null)}
              onDrop={(e) => {
                const dragged = e.dataTransfer.getData(TAB_DRAG);
                setDropAt(null);
                if (dragged && dragged !== id) onMove(dragged, index);
              }}
              data-testid="view-tab"
              className={`flex flex-shrink-0 items-center rounded-xl border-l-2 transition-colors duration-[var(--dur-instant)] ${dropAt === index ? "border-[var(--coral)]" : "border-transparent"} ${active ? "bg-[var(--paper)] shadow-[var(--shadow-pill)] ring-1 ring-[var(--line-2)] dark:bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}
            >
              {renaming === id ? (
                <input
                  autoFocus
                  defaultValue={view.name}
                  aria-label="View name"
                  onBlur={(e) => {
                    onRename(id, e.target.value);
                    setRenaming(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") setRenaming(null);
                  }}
                  className="h-[30px] w-32 rounded-xl bg-[var(--paper)] px-3 text-[13px] text-[var(--ink)] outline-none"
                />
              ) : (
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onSelect(id)}
                  aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
                  onKeyDown={(e) => {
                    if (readOnly || !e.altKey) return;
                    if (e.key === "ArrowLeft" && index > 0) {
                      e.preventDefault();
                      onMove(id, index - 1);
                    } else if (e.key === "ArrowRight" && index < doc.viewOrder.length - 1) {
                      e.preventDefault();
                      onMove(id, index + 1);
                    }
                  }}
                  onDoubleClick={() => !readOnly && !view.locked && setRenaming(id)}
                  onContextMenu={(e) => {
                    if (readOnly) return;
                    e.preventDefault();
                    setTabMenu({ id, anchor: { x: e.clientX, y: e.clientY } });
                  }}
                  className={`flex h-[30px] items-center gap-1.5 rounded-xl px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${active ? "font-semibold text-[var(--ink)]" : "font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"}`}
                >
                  {(() => {
                    const Glyph = GLYPHS[view.type] ?? Table2;
                    // The open view's glyph is coral (coral marks the current item, as on the rail). The line icon takes the
                    // text color of what is around it, so the color goes on a wrapper.
                    return (
                      <span className={`flex ${active ? "text-[var(--coral-ink)]" : ""}`} aria-hidden="true">
                        <Glyph className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    );
                  })()}
                  {view.name}
                  {view.locked ? <Lock className="h-3 w-3 text-[var(--ink-3)]" aria-label="Locked" /> : null}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {!readOnly ? (
        <button
          type="button"
          aria-label="Add view"
          aria-haspopup="menu"
          onClick={(e) => setMenu(anchorOf(e.currentTarget))}
          className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-xl text-[var(--ink-2)] hover:bg-[var(--hover)]"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}
      {tabMenu ? (
        <FloatingPanel anchor={tabMenu.anchor} onClose={() => setTabMenu(null)} label={`Actions for ${doc.views[tabMenu.id]?.name ?? 'view'}`} role="menu" className="w-[200px]">
          <MenuList
            onDone={() => setTabMenu(null)}
            entries={[
              { id: 'rename', label: 'Rename', icon: <Pencil className="h-4 w-4" strokeWidth={1.7} />, disabled: doc.views[tabMenu.id]?.locked === true, onSelect: () => setRenaming(tabMenu.id) },
              { id: 'duplicate', label: 'Duplicate view', icon: <CopyPlus className="h-4 w-4" strokeWidth={1.7} />, onSelect: () => onDuplicate(tabMenu.id) },
              { id: 'lock', label: doc.views[tabMenu.id]?.locked === true ? 'Unlock view' : 'Lock view', icon: <Lock className="h-4 w-4" strokeWidth={1.7} />, onSelect: () => onLock(tabMenu.id, doc.views[tabMenu.id]?.locked !== true) },
              ...(doc.viewOrder.length > 1 ? [{ id: 'delete', label: 'Delete view', icon: <Trash2 className="h-4 w-4" strokeWidth={1.7} />, danger: true, divider: true, disabled: doc.views[tabMenu.id]?.locked === true, onSelect: () => onDelete(tabMenu.id) }] : []),
            ]}
          />
        </FloatingPanel>
      ) : null}
      {menu ? (
        <FloatingPanel anchor={menu} onClose={() => setMenu(null)} label="Add a view" role="menu">
          <MenuList
            onDone={() => setMenu(null)}
            entries={ADDABLE_VIEWS.map((v) => {
              const Glyph = GLYPHS[v.type];
              return { id: v.type, label: v.label, icon: <Glyph className="h-4 w-4" />, onSelect: () => onAdd(v.type) };
            })}
          />
        </FloatingPanel>
      ) : null}
    </div>
  );
}
