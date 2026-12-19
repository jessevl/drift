/**
 * @file LinkedFolderView.tsx
 * @description A linked folder in the Drive: a directory of the server's disk listed live (sorted, paged, as rows or tiles), a path trail, name search over the folder, preview through Drive's viewers, Copy into Drive, and for workspace owners the choice of who sees the folder. The toolbar says "Read-only. Lives on the server's disk." and nothing here can change the disk.
 * Used by: the `/drive/linked/$name` route.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { countText } from '@/app/shell/statusText';
import { LINKED_READ_ONLY, type LinkedEntry, type LinkedSort, type LinkedSortBy } from '@/api/linkedApi';
import { copyLinkedIntoDrive } from '@/api/linkedCopy';
import { ArrowDown, ArrowUp, Copy, LayoutGrid, List, Lock, Search, Users } from '@/items/icons/lucide';
import { LinkedMark } from '@/items/linked/LinkedMark';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useLinkedStore, useLinkedToken } from '@/stores/linkedStore';
import { useStageText } from '@/stores/stageStatsStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { Select } from '@frameer/components/ui';
import { STAGE_SCROLL, stageScroll } from '@frameer/shell/stageScroll';
import { LinkedAccessDialog } from './LinkedAccessDialog';
import { LinkedRows, LinkedTiles } from './LinkedList';
import { LinkedPreview } from './LinkedPreview';
import { useLinkedListing, useLinkedSearch, useOpenedLinked } from './useLinkedListing';

const PILL = 'inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line-2)] px-3 text-sm font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';
const CRUMB = 'rounded px-1 text-[13px] text-[var(--ink-2)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

const SORTS: { by: LinkedSortBy; label: string }[] = [
  { by: 'name', label: 'Name' },
  { by: 'updated', label: 'Modified' },
  { by: 'size', label: 'Size' },
  { by: 'kind', label: 'Kind' },
];

const parentOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf('/'), 0));

export function LinkedFolderView({ name, path }: { name: string; path: string }) {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId) ?? '';
  const isOwner = useWorkspaceStore((s) => s.currentWorkspace?.role === 'owner');
  const known = useLinkedStore((s) => s.workspace !== workspace || s.folders.some((f) => f.name.toLowerCase() === name.toLowerCase()));
  const load = useLinkedStore((s) => s.load);
  const navigate = useNavigate();
  const token = useLinkedToken(workspace || null, name);

  const [sortBy, setSortBy] = useState<LinkedSortBy>('name');
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');
  const [tiles, setTiles] = useState(false);
  const [query, setQuery] = useState('');
  const [previewing, setPreviewing] = useState<LinkedEntry | null>(null);
  const [accessOpen, setAccessOpen] = useState(false);
  const sort = useMemo<LinkedSort>(() => ({ by: sortBy, dir }), [sortBy, dir]);

  useEffect(() => {
    if (workspace) void load(workspace);
  }, [workspace, load]);
  useOpenedLinked(workspace, name);
  const listing = useLinkedListing(workspace, name, path, sort);
  const search = useLinkedSearch(workspace, name, query);
  const searching = query.trim() !== '';
  const shown = searching ? search.entries : listing.entries;
  useStageText(searching ? null : countText(listing.total, 'item', 'items'));

  const goto = useCallback((to: string) => void navigate({ to: '/drive/linked/$name', params: { name }, search: { path: to } }), [navigate, name]);
  const open = useCallback(
    (entry: LinkedEntry) => {
      if (entry.type === 'folder') {
        setQuery('');
        goto(entry.path);
      } else setPreviewing(entry);
    },
    [goto],
  );
  const copy = useCallback(
    (entry: { path: string; name: string }) => {
      useDestinationPickerStore.getState().requestChoose(`Copy ${entry.name} into Drive`, (folderId) => void copyLinkedIntoDrive(workspace, name, entry.path, folderId));
    },
    [workspace, name],
  );

  // The next page loads when the virtualized rows near the end of what is loaded.
  const { hasMore, loadMore } = listing;
  const nearEnd = useCallback(() => {
    if (hasMore && !searching) loadMore();
  }, [hasMore, loadMore, searching]);
  const scrollRef = useRef<HTMLElement | null>(null);

  const segments = path ? path.split('/') : [];
  const files = useMemo(() => shown.filter((e) => e.type === 'file'), [shown]);
  const listProps = { workspace, name, token, entries: shown, onOpen: open, onCopy: copy, showPath: searching, scrollRef, onNearEnd: nearEnd };

  if (!known) {
    return (
      <section aria-labelledby="stage-title" className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
        <h1 id="stage-title" className="text-[21px] font-semibold text-[var(--ink)]">
          Folder not available
        </h1>
        <p className="text-sm text-[var(--ink-2)]">It may not be linked any more, or it is not shared with you.</p>
      </section>
    );
  }

  return (
    <section ref={scrollRef} aria-labelledby="stage-title" {...stageScroll} className={`relative h-full overflow-y-auto ${STAGE_SCROLL}`}>
      <div className="px-[18px] pb-2 pt-3.5">
        <div className="flex items-center gap-3">
          <LinkedMark size="lg" />
          <div className="min-w-0">
            <h1 id="stage-title" className="truncate text-[21px] font-semibold text-[var(--ink)]">
              {segments.length > 0 ? segments[segments.length - 1] : name}
            </h1>
            <p data-testid="linked-readonly" className="flex items-center gap-1 text-[12.5px] text-[var(--ink-2)]">
              <Lock className="h-3 w-3" strokeWidth={1.8} aria-hidden="true" />
              {LINKED_READ_ONLY}
            </p>
          </div>
        </div>
        <nav aria-label="Path" className="mt-2 flex flex-wrap items-center gap-0.5">
          <button type="button" className={CRUMB} onClick={() => goto('')} aria-current={path === '' ? 'page' : undefined}>
            {name}
          </button>
          {segments.map((segment, i) => (
            <span key={segments.slice(0, i + 1).join('/')} className="flex items-center gap-0.5">
              <span aria-hidden="true" className="text-[var(--ink-3)]">
                /
              </span>
              <button type="button" className={CRUMB} onClick={() => goto(segments.slice(0, i + 1).join('/'))} aria-current={i === segments.length - 1 ? 'page' : undefined}>
                {segment}
              </button>
            </span>
          ))}
        </nav>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="relative block min-w-[200px] flex-1 sm:max-w-xs">
            <span className="sr-only">Search {name} by name</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-3)]" strokeWidth={1.7} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`Search ${name}`}
              className="h-8 w-full rounded-full border border-[var(--line-2)] bg-[var(--paper)] pl-9 pr-3 text-sm text-[var(--ink)] placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
            />
          </label>
          <Select aria-label="Sort by" size="sm" value={sortBy} onChange={(value) => setSortBy(value as LinkedSortBy)} options={SORTS.map((s) => ({ value: s.by, label: s.label }))} />
          <button type="button" className={PILL} aria-label={dir === 'asc' ? 'Sorted ascending, switch to descending' : 'Sorted descending, switch to ascending'} onClick={() => setDir(dir === 'asc' ? 'desc' : 'asc')}>
            {dir === 'asc' ? <ArrowUp className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" /> : <ArrowDown className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />}
          </button>
          <button type="button" className={PILL} aria-pressed={tiles} aria-label={tiles ? 'Show as list' : 'Show as tiles'} onClick={() => setTiles(!tiles)}>
            {tiles ? <List className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" /> : <LayoutGrid className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />}
          </button>
          <span className="ml-auto flex items-center gap-2">
            <button type="button" className={PILL} onClick={() => copy({ path, name: segments.length > 0 ? segments[segments.length - 1] ?? name : name })}>
              <Copy className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
              Copy this folder into Drive
            </button>
            {isOwner ? (
              <button type="button" className={PILL} onClick={() => setAccessOpen(true)}>
                <Users className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                Who can see this
              </button>
            ) : null}
          </span>
        </div>
      </div>

      <div className="space-y-3 px-[18px] pb-28">
        {path !== '' && !searching ? (
          <button type="button" className={PILL} onClick={() => goto(parentOf(path))}>
            <ArrowUp className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
            Up
          </button>
        ) : null}
        {searching && search.status === 'loading' ? (
          <p role="status" className="px-6 py-10 text-center text-sm text-[var(--ink-2)]">
            Searching…
          </p>
        ) : searching && search.status === 'error' ? (
          <p role="alert" className="px-6 py-10 text-center text-sm text-[var(--ink-2)]">
            Search is not available right now.
          </p>
        ) : !searching && listing.status === 'loading' ? (
          <p role="status" aria-busy="true" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
            Loading…
          </p>
        ) : !searching && listing.status === 'error' ? (
          <p role="alert" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
            Could not read this folder. It may have moved or the disk may be missing.
          </p>
        ) : shown.length === 0 ? (
          <EmptyState kind="folder" testId="linked-empty">
            {searching ? 'No names match. The index refreshes when you open the folder and every hour.' : 'This folder is empty.'}
          </EmptyState>
        ) : tiles ? (
          <LinkedTiles {...listProps} />
        ) : (
          <LinkedRows {...listProps} />
        )}
        {!searching && listing.loadingMore ? (
          <p role="status" className="py-3 text-center text-sm text-[var(--ink-2)]">
            Loading…
          </p>
        ) : null}
      </div>

      {previewing ? <LinkedPreview workspace={workspace} name={name} files={files} current={previewing} onChange={setPreviewing} onClose={() => setPreviewing(null)} onCopy={copy} /> : null}
      {accessOpen ? <LinkedAccessDialog workspace={workspace} name={name} onClose={() => setAccessOpen(false)} /> : null}
    </section>
  );
}
