/**
 * @file Tree.tsx
 * @description An accessible tree of rows: roving focus, arrow-key navigation (up, down, left to collapse or go to the parent, right to expand or go to the first child, Home, End), 32 px rows with the current-item style and an expand toggle.
 * Ported from planneer@a73f6b2:frontend/src/components/layout/TreeSection.tsx and components/common/TreeSidebarItem.tsx
 *
 * Rows: 8 px inset, a 12 px chevron slot when the tree has openable rows, 16 px per level,
 * a 9 px gap between icon and label. On touch (`pointer: coarse`, the phone's drawer) every row, chevron and + is a 44 px target:
 * the rows grow to 44 px with the same type and no gap between them, and the chevron slot widens to 44 px; desktop rows keep 32 px. The current row has the coral soft background, ring and coral-ink text
 * (4.63:1 on the tinted sidebar card in light mode, 6.7:1 in dark mode).
 *
 * The caller flattens its nodes into rows (see treeRows.ts) and owns the expanded state; the tree only renders and moves
 * focus. Each row is a real link; the chevron is a mouse affordance for the same toggle the arrow keys do. A plain click (or Enter) on a
 * row shows it current at once and changes the route after the frame that paints it: the new route's view takes its time
 * (a page's editor, 50-60 ms at 4x CPU), and the row answers the click first.
 *
 * A row that can hold things (a folder, a page) has a + at its end: always on the current row, on hover on the others. It opens the
 * create chooser already set on that place. The item menu (right click, the Menu key, or a long press on touch) offers the same as "Add inside…" on a plain folder; a page has Add subpage there already.
 * Used by: the panes.
 */
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type TouchEvent } from 'react';
import { useRouter } from '@tanstack/react-router';
import { useLongPress } from '@frameer/hooks/useLongPress';
import { LineIcon } from '@frameer/icons/LineIcon';
import { ArrowDown, ArrowUp, ChevronRight, Plus } from '@/items/icons/lucide';
import { isPageFolder } from '@/items/pageFolders';
import { isContainerType, shownName } from '@/items/registry';
import type { Item } from '@/items/types';
import { dragSourceProps, useDropTarget, type DropTargetSpec } from '@/items/dnd/useItemDnd';
import { useAlbumDropTarget } from '@/items/dnd/useAlbumDropTarget';
import { useTaskListDropTarget } from '@/items/dnd/useTaskDnd';
import { RenameField } from '@/items/children/parts';
import { anchorOf } from '@/items/ui/anchor';
import { HiddenSubpagesGlyph } from '@/items/ui/HiddenSubpagesGlyph';
import type { MenuEntry } from '@/items/ui/MenuList';
import { useCreateSheetStore } from '@/stores/createSheetStore';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { placeOfItem } from '../createPlaces';
import { isRenamingOn, useRenameStore } from '@/stores/renameStore';
import { ItemName } from '@/items/ui/ItemName';
import { useDraftName } from '@/stores/draftNameStore';
import { AppLink } from '@frameer/shell/AppLink';
import { isContextMenuKey, nextFocusIndex, type TreeRowData } from './treeKeys';
import { useReorderDrop } from './useReorderDrop';

const INSET = 8;
const INDENT = 16;
/** The chevron slot (12 px and the 9 px gap) as a CSS variable, so touch can widen it to a 44 px target (the `ul` sets it). */
const CHEVRON_SLOT = 'var(--tree-chevron)';
/** The spec of a row that takes no drops. */
const NO_DROP: DropTargetSpec = { id: '\u0000none', name: '', container: null };

/** Opens the create chooser on the place a row stands for; false when the row's item holds nothing. */
function addInside(item: Item, anchor?: { x: number; y: number }): boolean {
  const place = placeOfItem(selectSnapshot(useItemsStore.getState()), item);
  if (place) useCreateSheetStore.getState().show({ anchor, preset: place });
  return place !== undefined;
}

/** The row's own menu entries, before the item's: Add inside… for a place, Move up and down for a page among its siblings. */
function rowEntries(row: TreeRowData): MenuEntry[] {
  const item = row.item;
  // Pages and pages with subpages have Add subpage in their menu already (they hold only pages); a plain folder gets Add inside….
  const add: MenuEntry[] = item && isContainerType(item.type) && !isPageFolder(item) ? [{ id: 'add-inside', label: 'Add inside…', icon: <LineIcon name="new" size={16} inherit />, onSelect: () => addInside(item) }] : [];
  const reorder = row.reorder;
  if (!reorder) return add;
  const at = reorder.siblingIds.indexOf(reorder.id);
  return [
    ...add,
    { id: 'move-up', label: 'Move up', icon: <ArrowUp className="h-4 w-4" strokeWidth={1.7} />, hint: 'Alt+↑', disabled: at <= 0, onSelect: () => reorder.onMove('up') },
    { id: 'move-down', label: 'Move down', icon: <ArrowDown className="h-4 w-4" strokeWidth={1.7} />, hint: 'Alt+↓', disabled: at === -1 || at >= reorder.siblingIds.length - 1, onSelect: () => reorder.onMove('down') },
  ];
}

/** Runs `callback` in a task after the next frame is painted. */
function afterPaint(callback: () => void): void {
  requestAnimationFrame(() => setTimeout(callback, 0));
}

/** Whether a click is a plain one that opens the row here (modified clicks go to the browser: a new tab, a download). */
function isPlainClick(event: MouseEvent): boolean {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

interface TreeProps {
  label: string;
  rows: TreeRowData[];
}

export function Tree({ label, rows }: TreeProps) {
  const container = useRef<HTMLUListElement>(null);
  const snapshot = useItemsStore(selectSnapshot);
  const router = useRouter();
  const currentKey = rows.find((row) => row.current)?.key;
  // The row just clicked, shown current until the route it opens is the current one (or the route did not change).
  const [pressed, setPressed] = useState<{ key: string; from: string | undefined } | null>(null);
  const pressedKey = pressed !== null && pressed.from === currentKey ? pressed.key : null;
  const isCurrent = (row: TreeRowData) => (pressedKey !== null ? row.key === pressedKey : row.current === true);
  // One row is tabbable: the current one, else the first.
  const tabbable = Math.max(0, rows.findIndex(isCurrent));
  // Rows from the shallowest depth with an openable row down reserve the chevron slot, so labels line up; rows above it
  // (the drive's root row) stay flush with the pane's other links instead of sitting a chevron to the right.
  const shallowest = Math.min(...rows.filter((row) => row.expanded !== undefined).map((row) => row.depth));
  const chevronFrom = Number.isFinite(shallowest) ? shallowest : Infinity;

  // The current row scrolls into view when it changes (a deep link, Back, a search result open a folder far down the tree).
  useEffect(() => {
    if (currentKey) container.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [currentKey, rows.length]);

  // After a reorder the rows are rebuilt; focus goes back to the row that moved.
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (refocus.current === null) return;
    const index = rows.findIndex((row) => row.key === refocus.current);
    refocus.current = null;
    if (index >= 0) container.current?.querySelectorAll<HTMLElement>('[role="treeitem"]')[index]?.focus();
  }, [rows]);

  // The row turns current in this click's own frame; the route, and the view it mounts, follow after that frame is painted.
  const open = (row: TreeRowData, href: string) => {
    setPressed({ key: row.key, from: currentKey });
    afterPaint(() => {
      router.history.push(href);
      // A push that did not happen (a blocker asking first) gives the current row back; one that did no longer matches `from`.
      setPressed(null);
    });
  };

  const focusRow = (index: number) => {
    container.current?.querySelectorAll<HTMLElement>('[role="treeitem"]')[index]?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const items = Array.from(container.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []);
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (index === -1) return;
    const menuItem = rows[index]?.item;
    const current = rows[index];
    if (menuItem && current && isContextMenuKey(event)) {
      event.preventDefault();
      useItemMenuStore.getState().open('menu', [menuItem], anchorOf(items[index] as HTMLElement), { extra: rowEntries(current), surface: 'tree' });
      return;
    }
    // Alt+Up and Alt+Down reorder a page among its siblings; focus stays on the page.
    if (current?.reorder && event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      refocus.current = current.key;
      current.reorder.onMove(event.key === 'ArrowUp' ? 'up' : 'down');
      return;
    }
    const { focus, toggle } = nextFocusIndex(rows, index, event.key);
    if (focus === null && toggle === null) return;
    event.preventDefault();
    if (toggle) rows[index]?.onToggle?.();
    if (focus !== null) focusRow(focus);
  };

  return (
    <ul ref={container} role="tree" aria-label={label} onKeyDown={onKeyDown} className="flex flex-col gap-0.5 [--tree-chevron:21px] pointer-coarse:gap-0 pointer-coarse:[--tree-chevron:44px] pointer-coarse:[--tree-row-h:2.75rem]">
      {rows.map((row, index) => {
        // Indent counts from the first level that has arrows: the root above it is not a level of its own.
        const start = INSET + (Number.isFinite(chevronFrom) ? Math.max(0, row.depth - chevronFrom) : row.depth) * INDENT;
        const addable = row.item !== undefined && placeOfItem(snapshot, row.item) !== undefined;
        const current = isCurrent(row);
        const shown = current === (row.current === true) ? row : { ...row, current };
        return (
          <li key={row.key} role="none" className="group/row relative flex items-center">
            {row.expanded !== undefined ? (
              <button
                type="button"
                tabIndex={-1}
                aria-hidden="true"
                onClick={row.onToggle}
                className="absolute z-10 flex h-8 w-5 items-center justify-center text-[var(--ink-3)] hover:text-[var(--ink)] pointer-coarse:h-11 pointer-coarse:w-11"
                style={{ left: start - 4 }}
              >
                <ChevronRight className={`h-3 w-3 transition-transform ${row.expanded ? 'rotate-90' : ''}`} strokeWidth={1.7} />
              </button>
            ) : null}
            <TreeItemLink row={shown} tabIndex={index === tabbable ? 0 : -1} paddingLeft={row.depth >= chevronFrom ? `calc(${start}px + ${CHEVRON_SLOT})` : `${start}px`} addable={addable} onOpen={open} />
            {addable && row.item ? <AddInsideButton item={row.item} label={row.label} shown={current} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The row's +: out of the tab order (the item menu's "Add inside…" is the keyboard's way), always shown on the current row, on hover elsewhere.
 * Hidden from assistive technology like the chevron: a tree may own only tree items (axe aria-required-children), and the
 * item menu offers the same to a screen reader. The label stays for the tooltip's words and the tests.
 */
function AddInsideButton({ item, label, shown }: { item: Item; label: string; shown: boolean }) {
  const shownLabel = shownName(label, item.type);
  // A page takes subpages; only a plain folder takes "inside" (one word for adding a child page everywhere).
  const subpage = item.type === 'page' || isPageFolder(item);
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden="true"
      aria-label={subpage ? `Add subpage to ${shownLabel}` : `Add inside ${shownLabel}`}
      title={subpage ? 'Add subpage' : 'Add inside'}
      data-testid="tree-add"
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        addInside(item, { x: box.left, y: box.bottom + 4 });
      }}
      className={`absolute right-1 z-10 flex h-6 w-6 items-center justify-center rounded-[var(--radius-tree)] text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] pointer-coarse:right-0 pointer-coarse:h-11 pointer-coarse:w-11 ${shown ? '' : 'opacity-0 group-hover/row:opacity-100 pointer-coarse:hidden'}`}
    >
      {/* The thin plus of the pane heading's add button. */}
      <Plus className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
    </button>
  );
}

/** What the mark says, spoken and as the tooltip. */
function hiddenSubpagesLabel(count: number): string {
  return `${count} ${count === 1 ? 'subpage' : 'subpages'}, hidden in the sidebar`;
}

function TreeItemLink({ row, tabIndex, paddingLeft, addable, onOpen }: { row: TreeRowData; tabIndex: number; paddingLeft: string; addable: boolean; onOpen: (row: TreeRowData, href: string) => void }) {
  const dnd = useDropTarget(row.drop ?? NO_DROP);
  const taskDnd = useTaskListDropTarget(row.taskDrop?.listId ?? null, row.taskDrop?.name ?? '');
  const albumDnd = useAlbumDropTarget(row.albumDrop ?? null);
  const reorderDnd = useReorderDrop(row.reorder, row.drop ? dnd : null);
  const dropping = (row.drop !== undefined && dnd.hovered && !dnd.refused) || taskDnd.hovered || (albumDnd.hovered && !albumDnd.refused);
  const renaming = useRenameStore((s) => row.item !== undefined && isRenamingOn(row.item.id, 'tree')(s));
  // A page being retitled shows its draft name here while it is typed.
  const label = useDraftName(row.item?.id, row.label);
  const dragged = row.dragItem ?? row.item;
  // A touch long press opens the row's menu, as a right click does: phones have no right button, and iOS shows its link preview instead of a context menu.
  const touchPoint = useRef({ x: 0, y: 0 });
  const press = useLongPress({
    enabled: row.item !== undefined,
    onLongPress: () => {
      if (row.item) useItemMenuStore.getState().open('menu', [row.item], touchPoint.current, { extra: rowEntries(row), surface: 'tree' });
    },
  });
  const common = {
    ...(dragged ? dragSourceProps(dragged, (item) => [item]) : {}),
    ...(row.item
      ? {
          onContextMenu: (event: MouseEvent) => {
            event.preventDefault();
            if (row.item) useItemMenuStore.getState().open('menu', [row.item], { x: event.clientX, y: event.clientY }, { extra: rowEntries(row), surface: 'tree' });
          },
        }
      : {}),
    ...(row.item
      ? {
          onTouchStart: (event: TouchEvent) => {
            const touch = event.touches[0];
            if (touch) touchPoint.current = { x: touch.clientX, y: touch.clientY };
            press.longPressHandlers.onTouchStart(event);
          },
          onTouchMove: press.longPressHandlers.onTouchMove,
          onTouchEnd: press.longPressHandlers.onTouchEnd,
          onTouchCancel: press.longPressHandlers.onTouchCancel,
          // The click that follows a long press would open the row under the finger.
          onClickCapture: (event: MouseEvent) => {
            if (press.consumeLongPress()) {
              event.preventDefault();
              event.stopPropagation();
            }
          },
        }
      : {}),
    ...(row.onWarm ? { onPointerEnter: row.onWarm, onPointerDown: row.onWarm } : {}),
    ...(row.drop ? { onDragEnter: dnd.onDragEnter, onDragOver: dnd.onDragOver, onDragLeave: dnd.onDragLeave, onDrop: dnd.onDrop } : {}),
    ...(row.reorder ? reorderDnd.handlers : {}),
    ...(row.albumDrop ? albumDnd.handlers : {}),
    ...(row.taskDrop ? { onDragEnter: taskDnd.onDragEnter, onDragOver: taskDnd.onDragOver, onDragLeave: taskDnd.onDragLeave, onDrop: taskDnd.onDrop } : {}),
    role: 'treeitem' as const,
    tabIndex,
    'aria-level': row.depth + 1,
    'aria-expanded': row.expanded,
    'aria-current': row.current ? ('page' as const) : undefined,
    'data-dropping': dropping ? 'true' : undefined,
    'data-drop-zone': reorderDnd.zone ?? (dropping ? 'inside' : undefined),
    'data-drop-hint': row.taskDrop ? 'Move here' : row.albumDrop ? 'Add here' : 'Move inside',
    style: { paddingLeft, '--drop-left': paddingLeft } as CSSProperties,
    className: `icon-hv flex h-[var(--tree-row-h)] min-w-0 flex-1 items-center gap-[9px] rounded-[var(--radius-tree)] ${row.current && addable ? 'pr-8 pointer-coarse:pr-12' : 'pr-2'} text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
      dropping
        ? 'bg-[var(--coral-soft)] text-[var(--ink)] shadow-[0_0_0_2px_var(--coral),0_0_0_7px_var(--coral-soft)]'
        : row.current
          ? 'bg-[var(--coral-soft)] font-medium text-[var(--coral-ink)] shadow-[inset_0_0_0_1px_var(--coral-line)]'
          : 'text-[var(--ink)] hover:bg-[var(--hover)]'
    }`,
  };
  // Rename turns the label into a text field in place; the row stops being a link while it is typed in.
  if (renaming && row.item) {
    return (
      <div className="flex h-[var(--tree-row-h)] min-w-0 flex-1 items-center gap-[9px] pr-2" style={{ paddingLeft }}>
        {row.icon}
        <RenameField item={row.item} context="app" />
      </div>
    );
  }
  const body = (
    <>
      {row.icon}
      {row.nameType ? <ItemName name={label} type={row.nameType} className="min-w-0 flex-1" /> : <span className="min-w-0 flex-1 truncate">{row.label}</span>}
      {row.hiddenSubpages !== undefined ? (
        <span
          data-testid="hidden-subpages"
          role="img"
          title={hiddenSubpagesLabel(row.hiddenSubpages)}
          aria-label={hiddenSubpagesLabel(row.hiddenSubpages)}
          className="inline-flex h-5 flex-none items-center gap-1 rounded-full border border-[var(--line-2)] bg-[var(--paper-3)] px-1.5 text-xs tabular-nums text-[var(--ink-2)]"
        >
          <HiddenSubpagesGlyph size={12} />
          {row.hiddenSubpages}
        </span>
      ) : null}
      {row.count !== undefined ? (
        row.countStyle === 'attention' ? (
          <span data-testid="smart-count" className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--coral)] px-1.5 text-xs font-semibold tabular-nums text-[var(--color-button-primary-text)]">
            {row.countLabel ?? row.count}
          </span>
        ) : (
          <>
            {/* With words for the count, a screen reader hears the words instead of the bare number. */}
            <span className="text-xs tabular-nums text-[var(--ink-2)]" title={row.countTitle} aria-hidden={row.countTitle ? true : undefined}>
              {row.countLabel ?? row.count}
            </span>
            {row.countTitle ? <span className="sr-only">, {row.countTitle}</span> : null}
          </>
        )
      ) : null}
    </>
  );

  if (row.href) {
    const href = row.href;
    return (
      <AppLink
        href={href}
        onClick={(event) => {
          if (!isPlainClick(event) || row.current) return;
          event.preventDefault();
          onOpen(row, href);
        }}
        {...common}
      >
        {body}
      </AppLink>
    );
  }
  // A group without a page of its own: it only opens and closes.
  return (
    <button type="button" onClick={row.onToggle} {...common}>
      {body}
    </button>
  );
}
