/**
 * @file TrashView.tsx
 * @description The Trash: the items deleted from the drive, those that expire soonest first (under "Leaving this week", then "Later"), each with the folder it was deleted from, who deleted it, how long is left as a bar and words ("Gone in 2 days", "18 days left"; the bar is coral past 80% of the 30 days), and Restore and Delete forever; Empty trash for all. Restoring puts an item back where it was (or at the root when that folder is gone); deleting for good asks first.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageTableView.tsx (the row layout)
 *
 * Reads `GET /api/trash` deleted-longest-ago first (the server's order, which is also what expires soonest), so the first page is all it needs; the next page loads when the end of the list scrolls into view, and "Show more" does the same for the keyboard. Reloads the first page when the queued deletes have reached the server.
 * Used by: the `/drive/trash` route.
 */
import { ItemName } from '@/items/ui/ItemName';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { Fragment, useEffect, useRef, useState } from 'react';
import { RotateCcw, Trash2 } from '@/items/icons/lucide';
import { toastError, toastSuccess } from '@frameer/components';
import { emptyTrash, purgeTrashItem } from '@/api/itemsApi';
import { fetchTrash, type TrashEntry } from '@/api/homeApi';
import { restoreItems } from '@/items/actions/operations';
import { followFreedSpace } from '@/items/freedSpace';
import { RowThumb } from '@/items/children/rowParts';
import { PathLine } from '@/features/search/PathLine';
import { isContainerType, shownName } from '@/items/registry';
import type { Item } from '@/items/types';
import { asListed } from '@/items/pageFolders';
import { useAuthStore } from '@/stores/authStore';
import { countLabel, formatBytes, relativeTime } from '@/lib/format';
import { useDeleteConfirmStore } from '@/stores/deleteConfirmStore';
import { useSyncStore } from '@/stores/syncStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { STAGE_SCROLL, stageScroll } from '@frameer/shell/stageScroll';
import { daysLeft, elapsedShare, expiryText, HOT_SHARE, trashSections } from './trashModel';
import { trashText } from '@/app/shell/statusText';
import { useStageText } from '@/stores/stageStatsStore';

const BUTTON = 'flex h-9 whitespace-nowrap items-center gap-1.5 rounded-full px-3 text-sm font-medium outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

export function TrashView() {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const pending = useSyncStore((s) => s.pendingCount);
  const me = useAuthStore((s) => s.user?.id);
  const [loaded, setItems] = useState<TrashEntry[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // Restored items stay out of the list while their restore is still on its way to the server.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const items = loaded && loaded.filter((entry) => !gone.has(entry.item.id));
  // The status line counts the trash, not the folder that was open before it.
  useStageText(items ? trashText(items.length, items.reduce((sum, entry) => sum + entry.item.size, 0), cursor !== null) : null);

  // Loads on arrival, and again when the queue of changes has been sent: a delete made a moment ago must show up.
  // The server lists what expires soonest first, so the first page is the top of the list.
  useEffect(() => {
    if (!workspace) return;
    let current = true;
    void (async () => {
      try {
        const page = await fetchTrash(workspace);
        if (!current) return;
        setItems(page.entries);
        setCursor(page.nextCursor);
        setNow(Date.now());
        setFailed(false);
      } catch {
        if (current) setFailed(true);
      }
    })();
    return () => {
      current = false;
    };
  }, [workspace, pending]);

  const loadingMore = useRef(false);
  const showMore = () => {
    if (!workspace || !cursor || loadingMore.current) return;
    loadingMore.current = true;
    fetchTrash(workspace, cursor)
      .then((page) => {
        setItems((current) => [...(current ?? []), ...page.entries]);
        setCursor(page.nextCursor);
      })
      .catch(() => toastError('Could not load more of the trash'))
      .finally(() => {
        loadingMore.current = false;
      });
  };

  // The end of the list asks for the next page as it comes into view.
  const showMoreRef = useRef(showMore);
  useEffect(() => {
    showMoreRef.current = showMore;
  });
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) showMoreRef.current();
    }, { rootMargin: '400px' });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sentinel, cursor]);

  const restore = async (item: Item) => {
    setGone((current) => new Set(current).add(item.id));
    if (!(await restoreItems([item]))) setGone((current) => new Set([...current].filter((id) => id !== item.id)));
  };

  const purge = (item: Item) =>
    useDeleteConfirmStore.getState().requestDelete({
      count: 1,
      name: item.name,
      onConfirm: () => {
        purgeTrashItem(item.id)
          .then(() => {
            setItems((current) => current?.filter((entry) => entry.item.id !== item.id) ?? current);
            toastSuccess('Deleted forever');
            if (workspace) followFreedSpace(workspace);
          })
          .catch((error: unknown) => toastError(error instanceof Error ? error.message : 'Could not delete the item'));
      },
    });

  const empty = () => {
    if (!workspace) return;
    useDeleteConfirmStore.getState().requestDelete({
      count: 0,
      onConfirm: () => {
        emptyTrash(workspace)
          .then(() => {
            setItems([]);
            toastSuccess('Trash emptied. The space comes free within minutes.');
            followFreedSpace(workspace);
          })
          .catch((error: unknown) => toastError(error instanceof Error ? error.message : 'Could not empty the trash'));
      },
    });
  };

  return (
    <section aria-labelledby="stage-title" {...stageScroll} className={`h-full overflow-y-auto ${STAGE_SCROLL}`}>
      <div className="flex items-center justify-between gap-3 px-[18px] pb-3 pt-3.5">
        <div>
          <h1 id="stage-title" className="text-[22px] font-bold leading-[1.15] tracking-[-0.01em] text-[var(--ink)] md:text-[28px]">
            Trash
          </h1>
          <p className="text-[13.5px] text-[var(--ink-2)]">Items stay for 30 days and count towards your storage until then.</p>
        </div>
        <button type="button" onClick={empty} disabled={!items || items.length === 0} className={`${BUTTON} border border-[var(--line-2)] text-[var(--coral-ink)] disabled:opacity-45`}>
          <Trash2 className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          Empty trash
        </button>
      </div>
      <div className="px-[18px] pb-28">
        {failed ? (
          <p role="alert" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
            Could not load the trash. Check your connection.
          </p>
        ) : items === null ? (
          <p role="status" aria-busy="true" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
            Loading…
          </p>
        ) : items.length === 0 ? (
          <EmptyState kind="trash" testId="trash-empty">
            The trash is empty. Deleted items wait here until you restore them.
          </EmptyState>
        ) : (
          <ul aria-label="Trash" className="overflow-clip rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]">
            <li aria-hidden="true" className="hidden h-8 items-center gap-3 border-b border-[var(--line)] bg-[var(--paper-2)] px-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)] md:flex">
              <span className="w-5" />
              <span className="min-w-0 flex-1">Name</span>
              <span className="w-[170px]">Original location</span>
              <span className="w-[110px]">Deleted by</span>
              <span className="w-[190px]">Expires</span>
              <span className="w-[200px]" />
            </li>
            {trashSections(items, now).map((section) => (
              <Fragment key={section.id}>
                <li role="presentation" className={`flex h-8 items-center border-b border-[var(--line)] px-3 text-[11px] font-semibold uppercase tracking-[0.08em] ${section.id === 'soon' ? 'text-[var(--coral-ink)]' : 'text-[var(--ink-2)]'}`}>
                  {section.label}
                </li>
                {section.entries.map(({ item: fetched, location, deletedByName, deletedBy, deleted }) => {
                  const item = asListed(fetched);
                  const left = daysLeft(deleted, now);
                  const share = elapsedShare(deleted, now);
                  return (
                    <li key={item.id} className="flex min-h-[54px] items-center gap-3 border-b border-[var(--line)] px-3 last:border-b-0">
                      <RowThumb item={item} />
                      <div className="min-w-0 flex-1">
                        <ItemName name={item.name} type={item.type} className="block text-sm font-medium text-[var(--ink)]" context="drive" />
                        <span className="block truncate text-[12px] text-[var(--ink-2)]">
                          {[
                            item.size > 0 ? formatBytes(item.size) : '',
                            isContainerType(item.type) && item.nativeCount + item.lazyCount > 0 ? countLabel(item.nativeCount + item.lazyCount) : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                          <span className="md:hidden">
                            {' '}
                            {location === '' ? 'Drive' : location} · deleted {relativeTime(deleted)} · {expiryText(left)}
                          </span>
                        </span>
                      </div>
                      <span data-testid="trash-location" className="hidden w-[170px] text-[12.5px] text-[var(--ink-2)] md:flex">
                        <PathLine path={location === '' ? 'Drive' : location} className="w-full" />
                      </span>
                      <span data-testid="trash-deleted-by" className="hidden w-[110px] truncate text-[12.5px] text-[var(--ink-2)] md:block">
                        {deletedBy !== '' && deletedBy === me ? 'You' : deletedByName || 'Someone'}
                      </span>
                      <span data-testid="trash-expiry" title={`Deleted ${relativeTime(deleted)}`} className="hidden w-[190px] items-center gap-2.5 md:flex">
                        <span aria-hidden="true" className="h-1 w-[70px] flex-shrink-0 overflow-hidden rounded-full bg-[var(--active)]">
                          <span className={`block h-full rounded-full ${share > HOT_SHARE ? 'bg-[var(--coral)]' : 'bg-[var(--ink-3)]'}`} style={{ width: `${Math.round(share * 100)}%` }} />
                        </span>
                        <span className="truncate text-[12px] text-[var(--ink-2)]">{expiryText(left)}</span>
                      </span>
                      <span className="flex w-[250px] flex-shrink-0 justify-end gap-1">
                        <button type="button" onClick={() => void restore(item)} aria-label={`Restore ${shownName(item.name, item.type)}`} className={`${BUTTON} bg-[var(--paper-3)] text-[var(--ink)]`}>
                          <RotateCcw className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                          <span className="max-sm:hidden">Restore</span>
                        </button>
                        <button type="button" onClick={() => purge(item)} aria-label={`Delete ${shownName(item.name, item.type)} forever`} className={`${BUTTON} text-[var(--coral-ink)]`}>
                          <Trash2 className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                          <span className="max-sm:hidden">Delete forever</span>
                        </button>
                      </span>
                    </li>
                  );
                })}
              </Fragment>
            ))}
          </ul>
        )}
        {cursor && items && items.length > 0 ? (
          <div ref={setSentinel} className="flex justify-center py-4">
            <button type="button" onClick={showMore} className={`${BUTTON} border border-[var(--line-2)] text-[var(--ink)]`}>
              Show more
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
