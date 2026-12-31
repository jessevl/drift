/**
 * @file ChildrenView.tsx
 * @description The listing of a container's children in three modes (the drive's List, Grid and Visual, switched in the docked bar; a page folder lists its subpages): tab pills with the Filter and Sort pills and the filter chips above (on a phone one line with the count and a View button, PhoneListHead), Share and New in the docked bar, multi-select (click, Shift, Cmd/Ctrl, box, Cmd+A) with the selection pill, a keyboard model (arrows, Enter, F2, Delete, copy/cut/paste, Cmd+Shift+N), drag-and-drop and a context menu. Rows come from the synced items, the server's listing, or both merged.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageCollection.tsx
 *
 * `indexSlot` is where a page folder's index page body goes, above or below the children by the view's placement.
 * Used by: the Drive stage (and so Home), page folders.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useRouter } from '@tanstack/react-router';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { toastError } from '@frameer/components';
import { useStageTools, type StageTool } from '@frameer/shell/stageTools';
import { applyFilters, tabCounts } from '@/items/filters';
import { folderHref, hrefOf } from '@/items/hrefs';
import { useOfficePresence } from '@/items/office/useOfficePresence';
import { hasBlob } from '@/items/registry';
import { useItemCommands } from '@/items/actions/useItemCommands';
import { createFolderIn } from '@/items/actions/createInContainer';
import { dragSourceProps } from '@/items/dnd/useItemDnd';
import { SelectionPill } from '@/items/SelectionPill';
import { useActiveLinkCount } from '@/items/sharing/useActiveLinkCount';
import { useSmartCounts } from '@/stores/useSmartCounts';
import { activeFilterCount, type ItemFilters, type ResolvedView } from '@/items/viewSettings';
import type { Item, SortField, SortSpec, ViewSettings } from '@/items/types';
import type { PanelAnchor } from '@/items/ui/anchor';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList } from '@/items/ui/MenuList';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useItemStateStore } from '@/stores/itemStateStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useDriveStore } from '@/stores/driveStore';
import { usePeopleStore } from '@/stores/peopleStore';
import { opensInOfficeEditor } from '@/items/office/officeSupport';
import { useQuickLookStore } from '@/stores/quickLookStore';
import { useShareDialogStore } from '@/stores/shareDialogStore';
import { isFresh, useRevealStore } from '@/stores/revealStore';
import { useRenameStore } from '@/stores/renameStore';
import { refKey, useSelectionStore, type ItemRef } from '@/stores/selectionStore';
import { useStageStatsStore } from '@/stores/stageStatsStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { ChildrenContext, type ChildrenContextValue, type GridProps } from './ChildrenContext';
import { FilterChips, TabPills, ToolbarPill } from './ContainerToolbar';
import { FolderHeader } from './FolderHeader';
import { PhoneListHead } from './PhoneListHead';
import { emptyStateFor } from './emptyStates';
import { EmptyView } from './EmptyView';
import { pickAndUpload } from '@/features/drive/upload/pickFiles';
import { isEditable, moveIndex } from './keyboard';
import { ListMode, type ListHeading } from './ListMode';
import { SubpagesHeader } from './SubpagesHeader';
import { groupSubpages, matchesSearch, readSubpageGroup } from './subpageTools';
import { TableMode } from './TableMode';
import { TileMode } from './TileMode';
import { VisualMode } from './VisualMode';
import { useBoxSelection } from './useBoxSelection';
import { cancelPrefetch, schedulePrefetch } from './prefetch';
import { useAddTool } from './useAddTool';
import { useChildrenRows, type ChildrenSource } from './useChildrenRows';
import { useFolderCounts } from './useFolderCounts';
import { useOffsetTop } from './useOffsetTop';
import { preloadThumbnails } from './useThumbUrl';
import type { ScrollApi } from './useVirtualRows';
import { SWITCH_MODES, sortEntries, sortLabel } from './viewModes';
import { ColumnsPanel } from './ColumnsPanel';
import { useElementWidth } from './useElementWidth';
import { STAGE_SCROLL, stageScroll } from '@frameer/shell/stageScroll';

/** The Visual mode groups by recency, so it lists newest first whatever sort the table keeps. */
/**
 * A page above its subpages shows loading lines until its document is in. The list stays out of sight until then: it would be drawn right under the lines and be pushed down by the whole page when it arrives, a layout shift of a few hundred pixels at every switch to a page folder.
 */
const LIST_HIDDEN_WHILE_PAGE_LOADS = '[[data-no-box]:has([aria-label="Loading_the_page"])+&]:invisible';

const RECENT_FIRST: SortSpec = { by: 'updated', dir: 'desc' };

const refOf = (item: Item): ItemRef => ({ type: item.type, id: item.id });

/** A clock that ticks once a minute, so "2 minutes ago" stays honest without re-rendering every row each second. */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

type Panel = { kind: 'sort' | 'columns'; anchor: PanelAnchor };

interface ChildrenViewProps {
  /** The folder whose children are listed; '' is the workspace root. */
  containerId: string;
  viewSettings: ResolvedView;
  onViewSettingsChange: (patch: Partial<ViewSettings>) => void;
  source: ChildrenSource;
  /** The body of a page folder's index page. It scrolls with the list. */
  indexSlot?: ReactNode;
  /** Content above the tabs (Home's greeting at the workspace root). The tabs scroll with the list either way. */
  /** The folder as an item, when the caller has it (a folder this device does not sync is not in the items store). */
  container?: Item | null;
}

export function ChildrenView({ containerId, viewSettings: view, onViewSettingsChange, source, indexSlot, container: containerProp }: ChildrenViewProps) {
  const router = useRouter();
  const commands = useItemCommands();
  useOfficePresence();
  const synced = useItemsStore((s) => (containerId ? s.byId[containerId] : undefined));
  const container = containerProp ?? synced;
  const { items: rows, status, hasMore, loadMore } = useChildrenRows(containerId, view.mode === 'visual' ? RECENT_FIRST : view.sort, source, view.mode, view.filters);
  const now = useMinuteClock();
  const phone = useIsMobile();

  // A page folder whose index body is drawn in the slot does not list its index page again.
  const hasSlot = indexSlot !== undefined && indexSlot !== null && container?.index;
  const all = useMemo(() => (hasSlot ? rows.filter((item) => item.id !== container?.index) : rows), [rows, hasSlot, container?.index]);
  // A page folder's subpages can also be searched (name and tags; the text is not saved) and grouped; the groups read top to bottom as the list's order.
  const [search, setSearch] = useState('');
  const names = usePeopleStore((s) => s.names);
  const searched = useMemo(() => {
    const filtered = applyFilters(all, view.filters, now);
    return hasSlot && search.trim() !== '' ? filtered.filter((item) => matchesSearch(item, search)) : filtered;
  }, [all, view.filters, now, hasSlot, search]);
  const sections = useMemo(() => (hasSlot ? groupSubpages(searched, readSubpageGroup(view.groupBy), now, (id) => names[id] ?? 'Someone') : []), [hasSlot, searched, view.groupBy, now, names]);
  const items = useMemo(() => (sections.length > 0 ? sections.flatMap((section) => section.items) : searched), [sections, searched]);
  const headings = useMemo<ListHeading[]>(
    () => sections.map((section, index) => ({ key: section.key, label: section.label, count: section.items.length, start: sections.slice(0, index).reduce((sum, each) => sum + each.items.length, 0) })),
    [sections],
  );
  // The loaded rows are the whole folder, or only its first pages, or (with a type picked) only that type: then the server counts for the tab pills.
  const oneType = view.filters.tab !== undefined && view.filters.tab !== 'all';
  const serverCounts = useFolderCounts(containerId, view.filters, source !== 'synced' && (hasMore || oneType), `${rows.length}`);
  const counts = useMemo(() => serverCounts ?? tabCounts(all, view.filters, now), [serverCounts, all, view.filters, now]);
  // Only the first pages are here and the server's counts are on their way: the tab row keeps its place but waits, so no pill
  // appears or widens (and moves the Filter and Sort pills) a moment after the list.
  // A folder still loading its first rows waits too: its type pills (Folders, Files) arrive with the rows.
  const waitingForCounts = (source !== 'synced' && hasMore && serverCounts === null) || (all.length === 0 && (status === 'loading' || (source !== 'synced' && status === 'idle')));
  // A count request that never answers must not hide the tabs for good.
  const [gaveUp, setGaveUp] = useState('');
  useEffect(() => {
    if (!waitingForCounts) return;
    const timer = window.setTimeout(() => setGaveUp(containerId), 1500);
    return () => window.clearTimeout(timer);
  }, [waitingForCounts, containerId]);
  const countsPending = waitingForCounts && gaveUp !== containerId;

  const scrollRef = useRef<HTMLDivElement>(null);
  const tableWidth = useElementWidth(scrollRef, 1200);
  const listRef = useRef<HTMLDivElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const tilesRef = useRef<HTMLDivElement>(null);
  const api = useRef<ScrollApi | null>(null);
  const scrollMargin = useOffsetTop(listRef, [slotRef, headRef]);

  // Selection ----------------------------------------------------------------
  const selection = useSelectionStore((s) => s.selected);
  const selectedIds = useMemo(() => new Set(Object.values(selection).map((ref) => ref.id)), [selection]);
  // The match counts of the smart folders in this listing, in one request.
  useSmartCounts(useMemo(() => items.filter((item) => item.type === 'smart').slice(0, 30).map((item) => ({ key: item.id })), [items]));
  const selectedItems = useMemo(() => items.filter((item) => selectedIds.has(item.id)), [items, selectedIds]);
  // The active item belongs to one container, so another folder starts with none.
  const [active, setActive] = useState<{ container: string; id: string | null }>({ container: containerId, id: null });
  const activeId = active.container === containerId ? active.id : null;
  const setActiveId = useCallback((id: string | null) => setActive({ container: containerId, id }), [containerId]);
  const starredStates = useItemStateStore((s) => s.byItem);
  const starred = useMemo(() => new Set(Object.values(starredStates).filter((s) => s.starred).map((s) => s.item)), [starredStates]);

  useEffect(() => {
    useSelectionStore.getState().setVisible(containerId || 'root', items.map(refOf));
  }, [containerId, items]);

  // Publishes the count and size for the hint pills. The folder's listing stays cached when this goes away: the next visit shows it at once and revalidates it.
  // A folder item that has not heard of the upload yet says 0 B: a complete, unfiltered listing knows the size too (a folder row's size counts what is inside it).
  const listedSize = !hasMore && activeFilterCount(view.filters) === 0 ? rows.reduce((sum, item) => sum + item.size, 0) : 0;
  const size = container ? Math.max(container.size, listedSize) : null;
  const total = counts.all ?? null;
  useEffect(() => {
    useStageStatsStore.getState().publish({ count: items.length, hasMore, size, total });
  }, [items.length, hasMore, size, total]);
  useEffect(() => {
    void usePeopleStore.getState().load(useWorkspaceStore.getState().currentWorkspaceId ?? '');
    return () => {
      useStageStatsStore.getState().clear();
    };
  }, [containerId]);

  // The keyboard reaching a folder loads its listing like a hover does, and in the grid the thumbnails around the focused
  // tile are fetched ahead (a Quick Look opens on them).
  useEffect(() => {
    const index = activeId ? items.findIndex((item) => item.id === activeId) : -1;
    const focused = items[index];
    if (!focused) return;
    schedulePrefetch(focused);
    if (view.mode === 'grid' || view.mode === 'visual') preloadThumbnails(items.slice(Math.max(0, index - 3), index + 4), view.mode === 'grid' ? 's' : 'm');
    return () => cancelPrefetch(focused.id);
  }, [activeId, items, view.mode]);

  const openFull = useCallback((item: Item) => router.history.push(hrefOf(item)), [router]);

  // Quick Look steps through what the listing shows; closing it makes the last item shown the active, selected row.
  const quickLook = useCallback(
    (item: Item) =>
      useQuickLookStore.getState().openFor(items, item.id, {
        onClose: (lastId) => {
          const last = items.find((candidate) => candidate.id === lastId);
          if (!last) return;
          setActiveId(last.id);
          useSelectionStore.getState().select(refOf(last));
        },
      }),
    [items, setActiveId],
  );
  // Double click and Enter preview a file in Quick Look; native types, and the files the document editor opens, open in their own full view (Space still previews those).
  const open = useCallback((item: Item) => (hasBlob(item.type) && !opensInOfficeEditor(item) ? quickLook(item) : openFull(item)), [quickLook, openFull]);

  const itemsFor = useCallback((item: Item): Item[] => (selectedIds.has(item.id) ? selectedItems.filter((i) => i.system === '') : [item]), [selectedIds, selectedItems]);

  const context = useMemo<ChildrenContextValue>(
    () => ({
      containerId,
      names: source === 'merged' ? 'drive' : 'app',
      view,
      selected: selectedIds,
      activeId,
      starred,
      now,
      click: (item, event) => {
        const store = useSelectionStore.getState();
        setActiveId(item.id);
        const plain = !event.shiftKey && !event.metaKey && !event.ctrlKey;
        // A plain click on one of several selected items narrows to it (a drag from it still takes all of them).
        if (plain && selectedIds.has(item.id) && selectedIds.size > 1) store.select(refOf(item));
        else store.handleItemClick(refOf(item), event);
      },
      open,
      openMenu: (item, anchor) => {
        const store = useSelectionStore.getState();
        // On a phone the menu acts on its row alone: a selection left behind would turn the next tap into a toggle.
        if (!phone && !selectedIds.has(item.id)) store.select(refOf(item));
        setActiveId(item.id);
        useItemMenuStore.getState().open('menu', itemsFor(item), anchor, { names: source === 'merged' ? 'drive' : 'app' });
      },
      toggleStar: (item) => commands.toggleStar([item], true),
      share: (item) => useShareDialogStore.getState().open(item),
      toggle: (item) => {
        setActiveId(item.id);
        useSelectionStore.getState().toggle(refOf(item));
      },
      dragSource: (item) => dragSourceProps(item, itemsFor),
    }),
    [containerId, source, view, selectedIds, activeId, setActiveId, starred, now, open, itemsFor, phone, commands],
  );

  // Box selection ------------------------------------------------------------
  const base = useRef<ItemRef[]>([]);
  const { box, handlers } = useBoxSelection({
    scrollRef,
    onStart: () => {
      base.current = useSelectionStore.getState().getSelected();
    },
    onSelect: (ids, additive) => {
      const wanted = new Set(ids);
      const refs = items.filter((item) => wanted.has(item.id)).map(refOf);
      useSelectionStore.getState().setSelection(additive ? [...base.current, ...refs.filter((r) => !base.current.some((b) => refKey(b) === refKey(r)))] : refs);
    },
    onClear: () => useSelectionStore.getState().clearSelection(),
  });

  // Keyboard -----------------------------------------------------------------
  const activeIndex = activeId ? items.findIndex((item) => item.id === activeId) : -1;

  const goTo = (index: number, extend: boolean) => {
    const item = items[index];
    if (!item) return;
    const store = useSelectionStore.getState();
    setActiveId(item.id);
    api.current?.scrollTo(index);
    if (!extend) {
      store.select(refOf(item));
      return;
    }
    const anchorIndex = store.anchor ? items.findIndex((i) => i.id === store.anchor?.id) : activeIndex;
    const from = anchorIndex < 0 ? index : anchorIndex;
    store.setSelection(items.slice(Math.min(from, index), Math.max(from, index) + 1).map(refOf));
  };

  const targetsOfKey = (): Item[] => (selectedItems.length > 0 ? selectedItems : items[activeIndex] ? [items[activeIndex]] : []);

  // A top-level folder's parent is the Drive root. The parent by its id: a folder this device does not sync is not in the items store, and falling back to the root sent people three levels up. At the root there is no parent and nothing happens.
  const goUp = () => {
    if (!container || containerId === '') return;
    if (container.parent === '') {
      router.history.push('/drive');
      return;
    }
    const parent = useItemsStore.getState().byId[container.parent];
    router.history.push(parent ? hrefOf(parent) : folderHref(container.parent));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (isEditable(event.target)) return;
    const meta = event.metaKey || event.ctrlKey;
    const store = useSelectionStore.getState();
    const columns = api.current?.columns ?? 1;

    // Backspace, Alt+Up and Cmd+Up go to the parent folder (never the root); Alt+Left/Right are the browser's history.
    const wantsUp = ((event.altKey || event.metaKey) && event.key === 'ArrowUp') || (event.key === 'Backspace' && !event.altKey && !meta && !event.shiftKey);
    if (wantsUp) {
      event.preventDefault();
      if (container) goUp();
      return;
    }
    const target = moveIndex(event.key, activeIndex, items.length, columns);
    if (target !== null && !meta) {
      event.preventDefault();
      goTo(target, event.shiftKey);
      return;
    }
    if (meta && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      store.selectAll();
      return;
    }
    if (meta && event.key.toLowerCase() === 'c') {
      event.preventDefault();
      commands.stash(targetsOfKey(), 'copy');
      return;
    }
    if (meta && event.key.toLowerCase() === 'x') {
      event.preventDefault();
      commands.stash(targetsOfKey(), 'cut');
      return;
    }
    if (meta && event.key.toLowerCase() === 'v') {
      event.preventDefault();
      commands.paste(containerId);
      return;
    }
    // Enter and F2 act on the item the keyboard is on; Delete on the whole selection.
    const first = items[activeIndex] ?? targetsOfKey()[0];
    if (event.key === 'Enter' && first) {
      event.preventDefault();
      open(first);
    } else if (event.key === ' ' && event.target === event.currentTarget && first) {
      event.preventDefault();
      quickLook(first);
    } else if (event.key === 'F2' && first) {
      event.preventDefault();
      commands.rename(first);
    } else if ((event.key === 'Delete' || (event.key === 'Backspace' && meta)) && targetsOfKey().length > 0) {
      event.preventDefault();
      commands.trash(targetsOfKey());
    } else if (event.key === 'Escape') {
      store.clearSelection();
    }
  };

  // Cmd+Shift+N makes a folder here and starts renaming it, wherever the focus is in the stage.
  // While the list of the folder just opened is still loading the focus is on the page, and a quick second Backspace (up, up) would be lost: the page takes the up keys then too.
  const goUpRef = useRef(goUp);
  useEffect(() => {
    goUpRef.current = goUp;
  });
  useEffect(() => {
    const onWindowKey = (event: globalThis.KeyboardEvent) => {
      const plainBackspace = event.key === 'Backspace' && !event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey;
      if (event.target === document.body && (plainBackspace || ((event.altKey || event.metaKey) && event.key === 'ArrowUp'))) {
        event.preventDefault();
        goUpRef.current();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'n' && !isEditable(event.target)) {
        event.preventDefault();
        void createFolderIn(containerId);
      }
    };
    window.addEventListener('keydown', onWindowKey);
    return () => window.removeEventListener('keydown', onWindowKey);
  }, [containerId]);

  // "Show" in the upload tray: scroll to the new file and flash it once (a list can be long, and the new name sorts anywhere).
  const reveal = useRevealStore((s) => s.id);
  useEffect(() => {
    if (!reveal) return;
    const { at, clear } = useRevealStore.getState();
    if (!isFresh(at)) return clear();
    const index = items.findIndex((item) => item.id === reveal);
    if (index < 0) return;
    clear();
    api.current?.scrollTo(index);
    // The row is drawn after the scroll lands; flash it when it is there.
    let tries = 0;
    const flash = () => {
      const row = scrollRef.current?.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(reveal)}"]`);
      if (!row) {
        if (tries++ < 12) requestAnimationFrame(flash);
        return;
      }
      row.classList.add('reveal-flash');
      row.addEventListener('animationend', () => row.classList.remove('reveal-flash'), { once: true });
    };
    requestAnimationFrame(flash);
  }, [reveal, items]);

  // A new or renamed item can be anywhere in a long list: bring the row being renamed into view.
  const renamingId = useRenameStore((s) => s.renamingId);
  useEffect(() => {
    const index = renamingId ? items.findIndex((item) => item.id === renamingId) : -1;
    if (index >= 0) api.current?.scrollTo(index);
  }, [renamingId, items]);

  // Tools of the tools pill ----------------------------------------------------
  const [panel, setPanel] = useState<Panel | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterCount = activeFilterCount(view.filters);
  const addTool = useAddTool(containerId);
  const onMode = onViewSettingsChange;
  const activeLinks = useActiveLinkCount(container?.id ?? null);
  // A phone switches the display in its View sheet, so More does not list the three again.
  // The docked bar of the drive: icon-only List, Grid and Visual, Share with a count of its active links (not on the workspace root), the coral split New. Filter and Sort sit in the chip row.
  const tools = useMemo<StageTool[]>(
    () => [
      ...(phone ? [] : SWITCH_MODES).map<StageTool>(({ mode, label, line }) => ({ id: `mode-${mode}`, label, line, section: 'View', active: view.mode === mode, onClick: () => onMode({ mode }) })),
      ...(container ? [{ id: 'share', label: 'Share', line: 'share', count: activeLinks, pill: true, onClick: () => useShareDialogStore.getState().open(container) } satisfies StageTool] : []),
      addTool,
    ],
    [phone, addTool, view.mode, onMode, container, activeLinks],
  );
  // A page folder's listing sits inside its page, whose own tools (star, side panel, more) stay in the pill.
  useStageTools(hasSlot ? null : tools);

  const setFilters = (filters: ItemFilters) => onViewSettingsChange({ filters });
  const sortBy = (field: SortField) => onViewSettingsChange({ sort: { by: field, dir: view.sort.by === field && view.sort.dir === 'asc' ? 'desc' : 'asc', ...(view.sort.foldersFirst === false ? { foldersFirst: false } : {}) } });
  const clearFilters = () => {
    setFilters({});
    setSearch('');
  };

  /** Opens a page made just now with the caret in its title. */
  const openNewPage = (created: Item) => {
    router.history.push(hrefOf(created));
    useRenameStore.getState().start(created.id, 'stage');
  };

  const createHere = async (type: 'folder' | 'page') => {
    if (type === 'folder') await createFolderIn(containerId);
    else {
      const created = await useItemsStore.getState().createItem({ type: 'page', name: 'Untitled', parent: containerId });
      openNewPage(created);
    }
  };

  const addSubpage = (pageId: string) => {
    useItemsStore
      .getState()
      .addSubpage(pageId, 'Untitled')
      .then(openNewPage)
      .catch((error: unknown) => toastError(error instanceof Error ? error.message : 'Could not add the subpage'));
  };

  // Rendering ----------------------------------------------------------------
  const gridProps: GridProps = {
    role: 'grid',
    tabIndex: 0,
    'aria-label': container ? `Contents of ${container.name}` : 'Contents of the drive',
    'aria-multiselectable': true,
    'aria-activedescendant': activeId ? `child-${activeId}` : undefined,
    onKeyDown,
  };
  const nearEnd = useCallback(() => {
    if (hasMore) loadMore();
  }, [hasMore, loadMore]);
  const loading = items.length === 0 && (status === 'loading' || (source !== 'synced' && status === 'idle'));
  // Opening a folder (Enter, a double click, Alt+Up) leaves the focus on the list, so ArrowDown, Backspace and Alt+Up work at once.
  // Only when the old list's focus fell to the page: a field, a menu or a dialog that holds it keeps it.
  const focusedFor = useRef('');
  useEffect(() => {
    if (loading || focusedFor.current === containerId) return;
    focusedFor.current = containerId;
    const now = document.activeElement;
    if (now && now !== document.body && now.isConnected && !now.closest('[role="grid"]')) return;
    scrollRef.current?.querySelector<HTMLElement>('[role="grid"]')?.focus({ preventScroll: true });
  }, [containerId, loading]);
  const placement = view.indexPlacement;
  const common = { items, scrollRef, api, gridProps, onNearEnd: nearEnd, scrollMargin };

  // A page folder shows as a page: its subpages are one list under the body, with their own tools in the Subpages header instead of tabs.
  // On a phone one line takes the place of both the header and the tabs.
  const phoneHead = phone && !hasSlot;
  const toolbar =
    hasSlot ? null : phoneHead ? (
      <PhoneListHead name={container?.name ?? 'Drive'} items={all} view={view} onChange={onViewSettingsChange} counts={countsPending || (oneType && source !== 'synced' && serverCounts === null) ? null : counts} shown={countsPending ? null : items.length} />
    ) : (
      <div className="flex flex-col gap-2.5 px-3.5 pb-3 pt-3.5 md:px-[18px]">
        <div aria-hidden={countsPending || undefined} className={countsPending ? 'invisible' : undefined}>
          <TabPills
            counts={counts}
            active={view.filters.tab ?? 'all'}
            onChange={(tab) => setFilters({ ...view.filters, tab })}
            onMore={() => setFiltersOpen((open) => !open)}
            afterFilter={<ToolbarPill line="sort" label={sortLabel(view.sort)} name={`Sort: ${sortLabel(view.sort)}`} open={panel?.kind === 'sort'} onClick={(anchor) => setPanel({ kind: 'sort', anchor })} />}
            trailing={view.mode === 'table' ? <ToolbarPill label="Columns" open={panel?.kind === 'columns'} onClick={(anchor) => setPanel({ kind: 'columns', anchor })} /> : undefined}
          />
        </div>
        {filtersOpen || filterCount > 0 ? <FilterChips items={all} filters={view.filters} onChange={setFilters} /> : null}
      </div>
    );

  // A drive folder (or the bare root) opens with its name, description and people; a page folder is a page.
  const header =
    !hasSlot && !phoneHead ? (
      <FolderHeader
        name={container?.name ?? 'Drive'}
        description={view.description}
        onDescription={(description) => onViewSettingsChange({ description })}
      />
    ) : null;

  return (
    <ChildrenContext.Provider value={context}>
      <div className="relative flex h-full min-h-0 flex-col">
        <div ref={scrollRef} {...handlers} {...stageScroll} className={`relative min-h-0 flex-1 overflow-y-auto px-3.5 pb-28 md:px-[18px] ${phoneHead ? 'bg-[var(--paper)]' : ''} ${STAGE_SCROLL} [&:has([data-testid=page-cover])]:pt-0`}>
          {/* The tabs scroll with the list, under the docked bar. */}
          {header || toolbar ? (
            <div ref={headRef} className="-mx-3.5 md:-mx-[18px]">
              {header}
              {toolbar}
            </div>
          ) : null}
          {indexSlot && placement === 'above' ? <div ref={slotRef} data-no-box className="-mx-3.5 md:-mx-[18px]">{indexSlot}</div> : null}
          {/* With a page above, the subpages share its 820 px column and left edge: the scroller pads 14 or 18 px and the page column 16 or 40, so the list pads the difference (2 or 22 px). */}
          <div ref={listRef} className={hasSlot ? `mx-auto w-full max-w-[864px] px-0.5 md:px-[22px] ${LIST_HIDDEN_WHILE_PAGE_LOADS}` : undefined}>
            {hasSlot && all.length > 0 ? (
              <SubpagesHeader count={items.length} view={view} onChange={onViewSettingsChange} all={all} search={search} onSearch={setSearch} onAdd={container?.index ? () => addSubpage(container.index) : undefined} />
            ) : null}
            {items.length === 0 ? (
              status === 'error' ? (
                <div role="alert" className="flex flex-col items-center gap-3 px-6 py-16 text-center text-sm text-[var(--ink-2)]">
                  Could not load this folder. Check your connection.
                  <button type="button" onClick={() => useDriveStore.getState().invalidate(containerId)} className="h-9 rounded-full border border-[var(--line-2)] px-4 font-medium text-[var(--ink)] hover:bg-[var(--hover)]">
                    Try again
                  </button>
                </div>
              ) : loading ? (
                <p role="status" aria-busy="true" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
                  Loading…
                </p>
              ) : (
                <EmptyView filtered={(filterCount > 0 || search.trim() !== '') && all.length > 0} state={emptyStateFor(container ?? null)} onCreate={(type) => void createHere(type === 'folder' ? 'folder' : 'page')} onClearFilters={clearFilters} onUpload={() => pickAndUpload('files', containerId)} />
              )
            ) : view.mode === 'table' ? (
              <TableMode {...common} onSort={sortBy} bleed={phoneHead} />
            ) : view.mode === 'list' ? (
              <ListMode {...common} headings={headings} />
            ) : view.mode === 'visual' ? (
              <VisualMode {...common} wrapperRef={tilesRef} />
            ) : (
              <TileMode {...common} wrapperRef={tilesRef} />
            )}
          </div>
          {indexSlot && placement === 'below' ? <div ref={slotRef} data-no-box className="-mx-3.5 md:-mx-[18px]">{indexSlot}</div> : null}
          {box ? <div aria-hidden="true" className="pointer-events-none absolute z-10 border border-[var(--coral-line)] bg-[var(--coral-soft)]" style={box} /> : null}
        </div>
        <SelectionPill items={selectedItems} commands={commands} onClear={() => useSelectionStore.getState().clearSelection()} />
      </div>
      {panel?.kind === 'sort' ? (
        <FloatingPanel anchor={panel.anchor} onClose={() => setPanel(null)} label="Sort by" role="menu">
          <MenuList entries={sortEntries(view, onViewSettingsChange)} onDone={() => setPanel(null)} />
        </FloatingPanel>
      ) : null}
      {panel?.kind === 'columns' ? (
        <FloatingPanel anchor={panel.anchor} onClose={() => setPanel(null)} label="Columns" autoFocus>
          <ColumnsPanel view={view} width={tableWidth} onChange={onViewSettingsChange} onClose={() => setPanel(null)} />
        </FloatingPanel>
      ) : null}
    </ChildrenContext.Provider>
  );
}
