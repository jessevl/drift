/**
 * @file CommandPalette.tsx
 * @description The command palette (⌘K / Ctrl+K) and the only search: scope tabs (All, Files, Photos, Pages, Tasks, People, Commands; Tab cycles; Photos is Photos' own search with its filters), plain-language filter chips ("pdf from Mila last week"), highlighted matches, results inside pages, PDFs and tasks in their own group, records of bases in theirs (opening the record panel), a preview with a real thumbnail, and a footer of keys. ⇧↵ shows every result here, ⌘S saves the search as a smart folder. Before anything is typed it lists recent searches, suggested filters and smart folders. Fully keyboard-operable.
 * Ported from planneer@a73f6b2:frontend/src/components/common/CommandPalette.tsx
 *
 * Used by: the app shell.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toastError } from '@frameer/components';
import { createMenu, createTarget } from '@/app/shell/createActions';
import { createNamedItem } from '@/app/shell/createNamed';
import { createInboxTask } from '@/app/shell/createTask';
import { saveSearchAsSmartFolder, searchIsActive } from '@/app/shell/saveSearch';
import { useCreate } from '@/app/shell/useCreate';
import { folderIdOfPath, itemIdOfPath } from '@/app/shell/views';
import { useRouterNavigation } from '@/app/useRouterNavigation';
import type { SearchRequest } from '@/api/searchApi';
import { hrefOf, recordHref } from '@/items/hrefs';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { useAuthStore } from '@/stores/authStore';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { usePeopleStore } from '@/stores/peopleStore';
import { useSmartCountsStore } from '@/stores/smartCountsStore';
import { openTaskInPanel } from '@/stores/taskUiStore';
import { useUIStore } from '@/stores/uiStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { PaletteFooter, PaletteInputRow, PaletteScopes } from './PaletteChrome';
import { PaletteFilterRow } from './PaletteFilterRow';
import { PalettePreview } from './PalettePreview';
import { PaletteResults } from './PaletteResults';
import { emptyEntries } from './paletteEmpty';
import { buildEntries, collapseEntries, cycleScope, entriesInScope, peopleEntries, scopeCounts, type PaletteAction, type PaletteEntry, type PaletteScope } from './paletteEntries';
import { extractFilters, filterChips, mergeFilters, withoutChip, type PaletteFilters } from './queryFilters';
import { readRecents, rememberSearch } from './recentSearches';
import { useServerSearch } from './useSearch';
import { withAiEntries } from './aiEntries';
import { useAiSearch } from './useAiSearch';
import { PalettePhotoFilters } from './PalettePhotoFilters';
import { photoEntries } from './photoFilters';
import { NO_PHOTO_FILTERS, photoFiltersActive, type PhotoFilters } from '@/items/photoQuery';
import { usePhotoSearch } from './usePhotoSearch';
import { useAiFeature } from '@/stores/compassStore';

const MIN_SERVER_QUERY = 2;
const COLLAPSED_LIMIT = 30;
const EXPANDED_LIMIT = 100;
const INCLUDE: NonNullable<SearchRequest['include']> = ['names', 'content', 'tasks', 'rows'];
const PHOTOS_COLLAPSED = 40;
const PHOTOS_EXPANDED = 100;

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return <PaletteDialog onClose={onClose} />;
}

const peopleOf = (names: Record<string, string>) => Object.entries(names).map(([id, name]) => ({ id, name }));

function PaletteDialog({ onClose }: { onClose: () => void }) {
  const me = useAuthStore((s) => s.user?.id ?? '');
  const names = usePeopleStore((s) => s.names);
  const people = useMemo(() => peopleOf(names), [names]);
  const nameOf = (id: string) => names[id] ?? 'Someone';

  // What the palette was opened with (Home's field, the rail's search): its filter words become chips.
  const [start] = useState(() => {
    const { paletteQuery, paletteFilters } = useUIStore.getState();
    const read = extractFilters(paletteQuery.trim() === '' ? '' : `${paletteQuery} `, peopleOf(usePeopleStore.getState().names), useAuthStore.getState().user?.id ?? '');
    return { text: read.rest.trim(), filters: mergeFilters(paletteFilters, read.filters) };
  });
  const [text, setText] = useState(start.text);
  const [filters, setFilters] = useState<PaletteFilters>(start.filters);
  const [photoFilters, setPhotoFilters] = useState<PhotoFilters>(NO_PHOTO_FILTERS);
  const [scope, setScope] = useState<PaletteScope>('all');
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState(0);
  // The palette opens on the whole workspace; "Search in <folder>" is a chip the person turns on.
  const [folderOn, setFolderOn] = useState(false);
  const [widened, setWidened] = useState<string | null>(null);
  const [recents, setRecents] = useState(readRecents);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const snapshot = useItemsStore(selectSnapshot);
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const nav = useRouterNavigation();
  const { run } = useCreate();
  const phone = useIsMobile();
  const smartCounts = useSmartCountsStore((s) => s.counts);
  const picturesOn = useAiFeature('pictures');
  const dialog = useRef<HTMLDivElement>(null);

  // Focus the field on open and give focus back on close.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => previous?.focus?.();
  }, []);

  // "Search in <folder>": the folder the palette was opened from (the open folder, or the folder of the open item).
  const openFolder = useMemo(() => {
    const pathname = nav.router.state.location.pathname;
    const folderId = folderIdOfPath(pathname) ?? snapshot.byId[itemIdOfPath(pathname) ?? '']?.parent ?? '';
    const folder = snapshot.byId[folderId];
    return folder && folder.type === 'folder' ? folder : null;
  }, [nav.router, snapshot]);
  const folder = openFolder && folderOn ? openFolder : null;

  const query = text.trim();
  const hasFilters = filterChips(filters, nameOf).length > 0;
  const idle = scope === 'all' && query === '' && !hasFilters;

  // Server results for longer queries, or for chips alone (the device only knows the items it has synced), 120 ms after the last keystroke; the device's own results are instant.
  const request = useMemo(
    () => ({ include: INCLUDE, limit: expanded ? EXPANDED_LIMIT : COLLAPSED_LIMIT, kinds: filters.kinds, people: filters.people, modified: filters.modified, due: filters.due, ...(folder ? { scope: folder.id } : {}) }),
    [expanded, filters, folder],
  );
  const server = useServerSearch(workspace, text, request, query.length >= MIN_SERVER_QUERY || hasFilters);
  // Compass's results (by meaning, by picture) come after, below the exact matches, and never hold them up.
  const ai = useAiSearch(workspace, text, !hasFilters && !folder);

  const built = useMemo(() => {
    const entries = withAiEntries(buildEntries({ snapshot, query, filters, hits: server.items, tasks: server.tasks, rows: server.rows, smartCounts, people, me, singleCreate: phone }), ai.meaning, ai.pictures);
    if (!folder) return entries;
    // Inside a folder only what lives below it; the server already narrowed its own results.
    return entries.filter((entry) => !entry.id.startsWith('item-') || (entry.action.kind === 'open' && (snapshot.byId[entry.action.id]?.path.includes(`/${folder.id}/`) ?? false)));
  }, [snapshot, query, filters, server.items, server.tasks, server.rows, smartCounts, people, me, folder, phone, ai.meaning, ai.pictures]);

  // The Photos scope is Photos' own search with its filters; it also runs under the other scopes for the tab's count.
  const photoQuery = useMemo(() => ({ ...photoFilters, text: query }), [photoFilters, query]);
  const photos = usePhotoSearch(workspace, photoQuery, expanded ? PHOTOS_EXPANDED : PHOTOS_COLLAPSED, scope === 'photos' || query.length >= MIN_SERVER_QUERY);
  const photoList = useMemo(() => photoEntries(photos.words, photos.pictures, photoQuery), [photos.words, photos.pictures, photoQuery]);
  const counts = useMemo(() => ({ ...scopeCounts(built), photos: photoList.filter((entry) => entry.group !== 'Commands').length }), [built, photoList]);

  // A search inside a folder that finds nothing there widens to the workspace by itself, and says so.
  const foundHere = built.some((entry) => entry.id.startsWith('item-') || entry.id.startsWith('server-'));
  // (Set during render, which React allows for a state of this component, instead of an effect that would render twice.)
  if (folder && query !== '' && !server.loading && !foundHere) {
    setFolderOn(false);
    setWidened(folder.name);
  }
  const full = useMemo(() => (scope === 'people' ? peopleEntries(people, query, me) : scope === 'photos' ? photoList : entriesInScope(built, scope)), [built, scope, people, query, me, photoList]);
  const entries = useMemo(
    () => (idle ? emptyEntries({ snapshot, recents, smartCounts, nameOf: (id) => names[id] ?? 'Someone', me }) : collapseEntries(full, scope, expanded)),
    [idle, snapshot, recents, smartCounts, names, me, full, scope, expanded],
  );
  // A Create row is never what Enter does while anything else was found: the first real result is the default.
  const firstChoice = Math.max(entries.findIndex((entry) => entry.group !== 'Create'), 0);
  const selected = active === 0 ? firstChoice : Math.min(active, Math.max(entries.length - 1, 0));
  const current = entries[selected];
  const folded = idle ? 0 : full.filter((entry) => entry.group !== 'Commands' && entry.group !== 'Create').length - entries.filter((entry) => entry.group !== 'Commands' && entry.group !== 'Create').length;

  const reset = () => {
    setActive(0);
    setExpanded(false);
  };

  const changeText = (value: string) => {
    const read = extractFilters(value, people, me);
    const found = read.rest !== value;
    if (found) setFilters((current) => mergeFilters(current, read.filters));
    setText(found ? read.rest : value);
    setWidened(null);
    reset();
  };

  const remember = () => {
    if (searchIsActive(text, filters) || filters.due) setRecents(rememberSearch({ q: text, filters, n: counts.all }));
  };

  const perform = (action: PaletteAction) => {
    switch (action.kind) {
      case 'filterPerson':
        setFilters((current) => mergeFilters(current, { people: [action.id] }));
        setText('');
        setScope('all');
        reset();
        input.current?.focus();
        return;
      case 'search':
        setFilters(action.filters);
        setText(action.q);
        reset();
        return;
      case 'applyFilter':
        setFilters((current) => mergeFilters(current, action.filters));
        reset();
        input.current?.focus();
        return;
      case 'open':
        remember();
        onClose();
        // A page opens in Pages and a task list in Tasks: the shell picks the app from the item's type, which the hit already knows (an item this device has not synced yet would open in the Drive first). Files and folders open in the Drive.
        if (action.type === 'page' || action.type === 'tasks') nav.router.history.push(hrefOf({ id: action.id, type: action.type }));
        else void nav.goToItem(action.id);
        return;
      case 'openTask':
        remember();
        onClose();
        nav.router.history.push(hrefOf({ id: action.list, type: 'tasks' }));
        openTaskInPanel(action.task);
        return;
      case 'openRow':
        remember();
        onClose();
        nav.router.history.push(recordHref(action.base, action.row));
        return;
    }
    onClose();
    switch (action.kind) {
      case 'go':
        nav.router.history.push(action.to);
        return;
      case 'create': {
        const entry = createMenu().find((e) => e.type === action.what);
        if (entry) void run(entry);
        return;
      }
      case 'createNamed': {
        // In the drive the item goes into the open folder; anywhere else into its kind's folder.
        const target = createTarget(nav.router.state.location.pathname, snapshot);
        void createNamedItem(action.type, action.name, target.view === 'drive' ? target.parent : undefined).then(
          (created) => nav.goToItem(created.id),
          (error: unknown) => toastError(error instanceof Error ? error.message : 'Could not create the item'),
        );
        return;
      }
      case 'createTask':
        createInboxTask(action.title).then(
          (task) => {
            nav.router.history.push('/tasks/inbox');
            openTaskInPanel(task.id);
          },
          (error: unknown) => toastError(error instanceof Error ? error.message : 'Could not create the task'),
        );
    }
  };

  const openInNewTab = (entry: PaletteEntry | undefined) => {
    if (!entry) return;
    const href =
      entry.action.kind === 'open'
        ? hrefOf({ id: entry.action.id, type: entry.type ?? 'file' })
        : entry.action.kind === 'openTask'
          ? hrefOf({ id: entry.action.list, type: 'tasks' })
          : entry.action.kind === 'openRow'
            ? recordHref(entry.action.base, entry.action.row)
            : null;
    if (!href) return;
    remember();
    window.open(href, '_blank', 'noopener');
  };

  const canSave = searchIsActive(text, filters);
  const saveSearch = () => {
    onClose();
    void saveSearchAsSmartFolder({ query: text, filters, scope: folder?.id }).then((created) => {
      if (created) void nav.goToItem(created.id);
    });
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    // Alt+1, Alt+2, … press the Photos scope's filters in order (by the key's place, so a Mac's Option characters do not get in the way).
    const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
    if (scope === 'photos' && event.altKey && !event.metaKey && !event.ctrlKey && digit) {
      const pill = dialog.current?.querySelector<HTMLElement>(`[data-photo-filter="${digit}"]`);
      if (pill) {
        event.preventDefault();
        pill.click();
      }
      return;
    }
    // ⌘S is the palette's own while it is open: it saves the search, or does nothing, and never the browser's page save.
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (canSave) saveSearch();
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setActive((selected + 1) % Math.max(entries.length, 1));
        return;
      case 'ArrowUp':
        event.preventDefault();
        setActive((selected - 1 + entries.length) % Math.max(entries.length, 1));
        return;
      case 'Enter': {
        event.preventDefault();
        if (event.shiftKey) {
          if (!idle) setExpanded(true);
        } else if (event.metaKey || event.ctrlKey) openInNewTab(current);
        else if (current) perform(current.action);
        return;
      }
      case 'Escape':
        event.preventDefault();
        onClose();
        return;
      case 'Tab':
        // Tab walks the scopes; the dialog keeps focus in its field.
        event.preventDefault();
        setScope(cycleScope(scope, event.shiftKey));
        reset();
    }
  };

  const status = idle ? '' : entries.length === 0 ? (server.loading ? 'Searching' : 'No results') : `${counts.all} ${counts.all === 1 ? 'result' : 'results'}`;
  const photosEmpty =
    query === '' && !photoFiltersActive(photoFilters)
      ? picturesOn
        ? 'Type a place, a month or what is in the photo, or pick a filter.'
        : 'Type a place, a camera or a month, or pick a filter.'
      : photos.loading
        ? 'Searching…'
        : 'No photos found.';
  const emptyText = idle ? null : scope === 'photos' ? photosEmpty : server.loading && query !== '' ? 'Searching…' : scope === 'all' || scope === 'files' ? 'Nothing found.' : `Nothing found in ${scope}.`;
  // Only Create rows: say plainly that nothing was found before offering to create it (after a widening too, once the whole workspace came back empty).
  const nothingFound = !idle && query !== '' && !server.loading && entries.length > 0 && entries.every((entry) => entry.group === 'Create');
  const nothingText = nothingFound ? `Nothing found${scope === 'all' || scope === 'files' ? '' : ` in ${scope}`} for “${query}”` : null;

  // On a phone the filters are their own scrolling row under the scopes, not squeezed beside them.
  const filterRow =
    scope === 'photos' ? (
      <PalettePhotoFilters
        compact={phone}
        workspace={workspace}
        picturesOn={picturesOn}
        filters={photoFilters}
        onChange={(next) => {
          setPhotoFilters(next);
          reset();
          input.current?.focus();
        }}
      />
    ) : (
    <PaletteFilterRow
      compact={phone}
      filters={filters}
      people={people}
      me={me}
      onChange={(next) => {
        setFilters(next);
        reset();
        input.current?.focus();
      }}
    />
    );
  // Photos' pills need the whole width: under the scopes, as on a phone, so every scope tab stays in view.
  const filterBelow = phone || scope === 'photos';
  // The field says what it searches: in Photos what Photos' own field says; otherwise, with Compass, that photos are found by what they show.
  const placeholder =
    scope === 'photos'
      ? picturesOn
        ? 'Search photos: place, month, what is in them'
        : 'Search photos: place, camera, month'
      : idle
        ? picturesOn
          ? 'Names, text inside pages and files, and what photos show'
          : 'Names and text inside pages, PDFs and tasks'
        : 'Search items, or type a command';

  return createPortal(
    <div className={`fixed inset-0 z-[300] flex items-start justify-center bg-[var(--scrim)] px-4 ${expanded ? "pt-[5vh]" : "pt-[12vh]"}`} onMouseDown={onClose} data-testid="palette-backdrop">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
        className={`flex w-full flex-col overflow-hidden rounded-[22px] border border-[var(--line)] bg-[var(--paper)] shadow-[var(--shadow-float)] ${expanded ? "h-[88vh] max-w-[1120px]" : "h-[640px] max-h-[76vh] max-w-[900px]"}`}
      >
        <PaletteInputRow
          inputRef={input}
          listId={listId}
          activeId={current ? `${listId}-${selected}` : undefined}
          text={text}
          chips={filterChips(filters, nameOf)}
          placeholder={placeholder}
          folderName={openFolder ? openFolder.name : null}
          folderOn={folderOn}
          onText={changeText}
          onRemoveChip={(key) => {
            setFilters((current) => withoutChip(current, key));
            reset();
          }}
          onFolder={(on) => {
            setFolderOn(on);
            setWidened(null);
            reset();
          }}
        />
        <PaletteScopes
          scope={scope}
          counts={idle ? null : counts}
          onScope={(next) => {
            setScope(next);
            reset();
            input.current?.focus();
          }}
          trailing={filterBelow ? undefined : filterRow}
        />
        {filterBelow ? filterRow : null}
        {widened ? (
          <p role="status" data-testid="palette-widened" className="flex-none border-b border-[var(--line)] px-4 py-2 text-[13px] text-[var(--ink-2)]">
            Nothing in {widened}. Showing the whole workspace.
          </p>
        ) : null}
        {expanded ? (
          <div className="flex h-10 flex-none items-center gap-2 border-b border-[var(--line)] px-4 text-[13px] text-[var(--ink-2)]" data-testid="palette-all-results">
            <b className="font-semibold text-[var(--ink)]">All results</b>
            <span>{counts.all}</span>
            <span className="flex-1" />
            <button type="button" onClick={() => setExpanded(false)} className="rounded-full px-2.5 py-1 font-medium outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
              Back to search
            </button>
          </div>
        ) : null}
        <div className="flex min-h-0 flex-1">
          <PaletteResults
            entries={entries}
            selected={selected}
            listId={listId}
            query={query}
            onHover={setActive}
            onChoose={(entry) => perform(entry.action)}
            emptyText={emptyText}
            nothingText={nothingText}
          />
          {expanded ? null : <PalettePreview entry={current} query={query} onOpen={(entry) => perform(entry.action)} />}
        </div>
        <p role="status" className="sr-only">
          {status}
        </p>
        <PaletteFooter filterKeys={scope === 'photos'} showAll={folded > 0 ? { total: folded + entries.filter((entry) => entry.group !== 'Commands' && entry.group !== 'Create').length } : null} canSave={canSave} onShowAll={() => setExpanded(true)} onSave={saveSearch} />
      </div>
    </div>,
    document.body,
  );
}
