/**
 * @file DestinationPicker.tsx
 * @description The modal that asks where items should go: a tree of folders (synced folders, plus the ones a folder lists when it is opened), a search box that finds folders anywhere, and a Move here / Copy here button. Folders that cannot take the items (the item itself, its subfolders, a type that does not accept it) are shown but cannot be chosen.
 * Based on planneer@a73f6b2:frontend/src/components/common/MoveToParentPicker.tsx
 *
 * Recent places (where things were lately made or moved, then folders opened; this device only) lead the list while the search is empty. On a phone the picker is a bottom sheet like every phone picker.
 * On a desktop the search field has the focus as the dialog opens; while a search has results, the first folder that can take the items is chosen, so typing a name and pressing Enter moves there. An Enter before the results of what was typed are in (here or in the loading shell) is held and runs once they arrive, if they hold a folder that fits; typing on or Escape drops it.
 * The tree's first level is drawn from the folders kept by `pickerFolders` (the item menu loads them as it opens) and refreshed from the server.
 * Opened through `destinationPickerStore`; rendered once by the item overlay host.
 * With `requestTasks` the same dialog moves tasks to a `.dtasks` file (`TaskListPicker`).
 * Used by: the Move to and Copy to actions, the title's Move, the create chooser's Choose…, the task menu.
 */
import { Fragment, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { ChevronRight, HardDrive } from '@/items/icons/lucide';
import { Modal, ModalFooter } from '@frameer/components';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { placesOfWorkspace, useRecentPlacesStore } from '@/stores/recentPlacesStore';
import { recentPlaces } from '@/stores/selectors/recentPlaces';
import { FloatingPanel } from './ui/FloatingPanel';
import { searchItemNames } from '@/api/searchApi';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { childrenOf, withVisited } from '@/stores/selectors/tree';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { copyItemsTo, moveItemsTo } from './actions/operations';
import { dropRefusal, type DropContainer } from './dnd/dropRules';
import { ItemGlyph } from './ItemGlyph';
import { TaskListPicker } from './TaskListPicker';
import { PickerSearch } from './PickerShell';
import { pickerTitle, pickerVerb } from './pickerTitle';
import { keptFolders, loadFolders } from './pickerFolders';
import { baseName, getTypeDef, isContainerType, shownName } from './registry';
import type { Item } from './types';

/** A place in the list: the workspace root, or a folder. */
interface Place {
  /** '' for the workspace root. */
  id: string;
  label: string;
  depth: number;
  item: Item | null;
  expandable: boolean;
  expanded: boolean;
}

/** A folder found by the search. */
type Hit = Pick<Item, 'id' | 'name' | 'type' | 'path' | 'icon' | 'color'>;

/** Folders the user opened that this device does not sync, and the root's: their subfolders, from the server (drawn at once from what was kept). */
function useLoadedFolders(expanded: ReadonlySet<string>) {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const [loaded, setLoaded] = useState<Record<string, readonly Item[]>>(() => {
    const root = workspace ? keptFolders(workspace, '') : undefined;
    const start: Record<string, readonly Item[]> = {};
    if (root) start[''] = root;
    return start;
  });
  const requested = useRef(new Set<string>());

  useEffect(() => {
    if (!workspace) return;
    for (const id of expanded) {
      if (requested.current.has(id)) continue;
      requested.current.add(id);
      loadFolders(workspace, id)
        .then((items) => setLoaded((current) => ({ ...current, [id]: items })))
        .catch(() => undefined);
    }
  }, [expanded, workspace]);

  return loaded;
}

function placesOf(snapshot: ReturnType<typeof selectSnapshot>, loaded: Record<string, readonly Item[]>, expanded: ReadonlySet<string>): Place[] {
  const places: Place[] = [{ id: '', label: 'Drive', depth: 0, item: null, expandable: true, expanded: expanded.has('') }];
  const walk = (parent: string, depth: number) => {
    const synced = childrenOf(snapshot, parent).filter((item) => isContainerType(item.type));
    const seen = new Set(synced.map((item) => item.id));
    const extra = (loaded[parent] ?? []).filter((item) => !seen.has(item.id) && !snapshot.byId[item.id] && isContainerType(item.type) && !item.deleted && !item.hidden);
    for (const item of [...synced, ...extra].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))) {
      const isOpen = expanded.has(item.id);
      places.push({ id: item.id, label: shownName(item.name, item.type), depth, item, expandable: item.lazyCount > 0 || (snapshot.childIds[item.id]?.length ?? 0) > 0 || item.nativeCount > 0, expanded: isOpen });
      if (isOpen) walk(item.id, depth + 1);
    }
  };
  if (expanded.has('')) walk('', 1);
  return places;
}

/** A search hit's name as shown (native extensions hidden). */
function hitName(hit: Hit | undefined): string | undefined {
  return hit ? shownName(hit.name, hit.type) : undefined;
}

/** Where a folder is, as a name: the last synced ancestor in its path, or Drive. */
function locationOf(path: string, byId: Readonly<Record<string, Item>>): string {
  const ids = path.split('/').filter(Boolean);
  const parent = ids[ids.length - 1];
  return parent ? (byId[parent] ? shownName(byId[parent].name, byId[parent].type) : 'In a folder') : 'Drive';
}

/** The picker is mounted only while it is open, so every request starts from the top with nothing chosen. */
export function DestinationPicker() {
  const open = useDestinationPickerStore((s) => s.open);
  const tasks = useDestinationPickerStore((s) => s.mode === 'tasks');
  if (!open) return null;
  return tasks ? <TaskListPicker /> : <PickerDialog />;
}

function PickerDialog() {
  const picker = useDestinationPickerStore();
  const { mode, items, onChoose, close, query } = picker;
  const choose = mode === 'choose';
  const upload = mode === 'upload';
  const snapshot = useItemsStore(selectSnapshot);
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set(['']));
  // What the user clicked; while a search has results and nothing was clicked, the first that fits is chosen.
  const [picked, setPicked] = useState<{ id: string; query: string } | null>(null);
  const [found, setFound] = useState<{ needle: string; hits: Hit[] }>({ needle: '', hits: [] });
  const loaded = useLoadedFolders(expanded);
  const needle = query.trim();
  const hits = needle === '' ? [] : found.hits;

  // Search finds folders anywhere in the workspace.
  useEffect(() => {
    if (!workspace || needle === '') return;
    let current = true;
    const timer = setTimeout(() => {
      searchItemNames(workspace, needle, 20, ['folder'])
        .then((results) => {
          if (current) setFound({ needle, hits: results.map(({ id, name, type, path, icon, color }) => ({ id, name, type, path, icon, color })) });
        })
        .catch(() => undefined);
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, needle, workspace]);

  const places = useMemo(() => placesOf(snapshot, loaded, expanded), [snapshot, loaded, expanded]);
  const phone = useIsMobile();
  const recentLists = useRecentPlacesStore((s) => placesOfWorkspace(s, workspace));
  // A move does not offer the folder the items are already in.
  const visited = useVisitedFoldersStore((s) => s.byId);
  // Folders with only files are not synced; the ones opened this session can still be recent places.
  const known = useMemo(() => withVisited(snapshot, visited), [snapshot, visited]);
  const recent = useMemo(() => recentPlaces(known, recentLists, new Set(mode === 'move' ? items.map((item) => item.parent) : []), 4), [known, recentLists, mode, items]);
  const copy = mode === 'copy';

  // Shared files go anywhere a file can be put.
  const refusalFor = (container: DropContainer) => (choose ? null : upload ? (container && !getTypeDef(container.type).canAccept('file') ? 'type' : null) : dropRefusal(items, container, copy));
  const containerOf = (id: string): DropContainer => {
    if (id === '') return null;
    const item: (Pick<Item, 'id' | 'type' | 'path'> & Partial<Pick<Item, 'index'>>) | undefined = known.byId[id] ?? places.find((p) => p.id === id)?.item ?? hits.find((h) => h.id === id);
    return item ? { id: item.id, type: item.type, path: item.path, index: item.index } : { id, type: 'folder', path: '/' };
  };

  const recentName = (id: string) => {
    const item = recent.find((place) => place.id === id);
    return item ? baseName(item.index ? (snapshot.byId[item.index] ?? item) : item) : undefined;
  };
  // A click counts for the search it was made in; typing on goes back to the first result that fits.
  const clicked = picked !== null && picked.query === needle ? picked.id : null;
  const firstFit = needle !== '' && found.needle === needle ? (found.hits.find((hit) => refusalFor(containerOf(hit.id)) === null)?.id ?? null) : null;
  const chosen = clicked ?? firstFit;
  const setChosen = (id: string) => setPicked({ id, query: needle });
  const chosenName = chosen === null ? null : chosen === '' ? 'Drive' : (places.find((p) => p.id === chosen)?.label ?? hitName(hits.find((h) => h.id === chosen)) ?? recentName(chosen) ?? 'folder');
  const canChoose = chosen !== null && refusalFor(containerOf(chosen)) === null;

  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = () => {
    if (chosen === null || !canChoose) {
      // The results for the text are not in yet: the Enter waits for them.
      if (clicked === null && needle !== '' && found.needle !== needle) picker.holdEnter();
      return;
    }
    if (upload || choose) {
      onChoose?.(chosen);
    } else void (copy ? copyItemsTo(items, chosen) : moveItemsTo(items, chosen));
    // A choice for a create is remembered when the item is made.
    if (!choose && workspace) useRecentPlacesStore.getState().recordUse(workspace, chosen);
    close();
  };

  // A held Enter runs when the results for the text are in, and is dropped if none of them fits.
  const resultsIn = needle === '' || found.needle === needle;
  const heldEnter = picker.heldEnter;
  const runHeldEnter = useEffectEvent(() => {
    if (useDestinationPickerStore.getState().takeHeldEnter()) submit();
  });
  useEffect(() => {
    if (heldEnter && resultsIn) runHeldEnter();
  }, [heldEnter, resultsIn]);

  const verb = pickerVerb(mode);
  const title = pickerTitle(picker);

  const row = (id: string, label: string, depth: number, item: Hit | Item | null, tree?: { expandable: boolean; expanded: boolean }, where?: string) => {
    const refusal = refusalFor(containerOf(id));
    const isChosen = chosen === id;
    return (
      <li key={id || 'root'} className="flex items-center" style={{ paddingLeft: depth * 16 }}>
        {tree ? (
          tree.expandable ? (
            <button
              type="button"
              onClick={() => toggle(id)}
              aria-label={`${tree.expanded ? 'Collapse' : 'Expand'} ${label}`}
              aria-expanded={tree.expanded}
              className="flex h-8 w-6 flex-shrink-0 pointer-coarse:h-11 pointer-coarse:w-11 items-center justify-center text-[var(--ink-3)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
            >
              <ChevronRight className={`h-3 w-3 transition-transform ${tree.expanded ? 'rotate-90' : ''}`} strokeWidth={1.7} aria-hidden="true" />
            </button>
          ) : (
            <span className="w-6 flex-shrink-0 pointer-coarse:w-11" />
          )
        ) : null}
        <button
          type="button"
          aria-pressed={isChosen}
          disabled={refusal !== null}
          title={refusal ? `Cannot ${verb.toLowerCase()} here` : undefined}
          onClick={() => setChosen(id)}
          className={`flex h-8 min-w-0 flex-1 pointer-coarse:h-11 items-center gap-2 rounded-[var(--radius-tree)] px-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-45 ${
            isChosen ? 'bg-[var(--coral-soft)] font-medium text-[var(--coral-ink)] shadow-[inset_0_0_0_1px_var(--coral-line)]' : 'text-[var(--ink)] enabled:hover:bg-[var(--hover)]'
          }`}
        >
          {item ? <ItemGlyph item={item} size="sm" /> : <HardDrive className="h-5 w-5 text-[var(--ink-2)]" strokeWidth={1.7} aria-hidden="true" />}
          <span className="truncate">{label}</span>
          {where ? <span className="ml-auto flex-shrink-0 text-xs font-normal text-[var(--ink-2)]">{where}</span> : null}
        </button>
      </li>
    );
  };

  const kicker = 'px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';
  const list = (
    <ul aria-label="Folders" className={`flex flex-col gap-0.5 overflow-y-auto ${phone ? 'max-h-[46dvh] min-h-[160px]' : 'max-h-[320px] min-h-[160px]'}`}>
      {query.trim() !== '' ? (
        hits.length > 0 ? (
          hits.map((hit) => row(hit.id, shownName(hit.name, hit.type), 0, hit, undefined, locationOf(hit.path, snapshot.byId)))
        ) : (
          <li key="none" className="px-2 py-6 text-center text-sm text-[var(--ink-2)]">No folder matches “{query.trim()}”.</li>
        )
      ) : (
        <>
          {recent.length > 0 ? (
            <>
              <li role="presentation" className={kicker}>Recent</li>
              {recent.map((item) => (
                // The same folder can be in the tree below; the fragment keeps the two rows' keys apart.
                <Fragment key={`recent:${item.id}`}>{row(item.id, baseName(item.index ? (snapshot.byId[item.index] ?? item) : item), 0, item, undefined, locationOf(item.path, known.byId))}</Fragment>
              ))}
              <li role="presentation" className={kicker}>All folders</li>
            </>
          ) : null}
          {places.map((place) => row(place.id, place.label, place.depth, place.item, { expandable: place.expandable, expanded: place.expanded }))}
        </>
      )}
    </ul>
  );
  const search = <PickerSearch label="Search folders" onEnter={submit} />;
  const footer = <ModalFooter onCancel={close} onSubmit={submit} submitLabel={chosenName ? (choose ? `Choose ${chosenName}` : `${verb} to ${chosenName}`) : `${verb} here`} submitDisabled={!canChoose} />;

  if (phone) {
    return (
      <FloatingPanel anchor={{ x: 0, y: 0 }} onClose={close} label={title} sheet autoFocus={false} header={<p className="text-base font-semibold">{title}</p>}>
        {search}
        {list}
        {footer}
      </FloatingPanel>
    );
  }
  return (
    <Modal isOpen onClose={close} title={title} titleStyle="heading" size="md" mobileFullScreen={false} footer={footer}>
      <div className="flex flex-col gap-3">
        {search}
        {list}
      </div>
    </Modal>
  );
}
