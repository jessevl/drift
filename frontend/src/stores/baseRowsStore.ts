/**
 * @file baseRowsStore.ts
 * @description The rows of the bases that are open. A base that fits on the device (up to 5,000 rows) is held whole in memory and the views filter, sort and group it there, so they work offline and answer at once. A larger base is read in windows: pages of 200 rows by keyset cursor for each view signature, fetched as the grid scrolls, with the rows cached in IndexedDB for offline use. A window keeps a bounded number of rows, and windows no view shows are dropped (`baseRowWindows.ts`). Writes go through the row sync (IndexedDB at once, queued for the server).
 * Used by: the base view, the grid and the other views, the toolbar.
 *
 * Rows never carry the document: field and view definitions come from `baseDocStore`. Realtime is announced per base
 * (`folders/base:<id>`) and read as "changed since my cursor", which `sync/bases` turns into `rows changed` events here.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { countRows, queryRowWindow, queryRows, type RowQuery, type WindowGroup, type WindowGroupBy, type WindowPage } from '@/api/baseRowsApi';
import { getCurrentUserId } from '@/api/client';
import { activeFilter, matchesFilter, rowComparator, searchTextOf, type EvalContext } from '@/items/bases/evaluate';
import type { BaseRow, CellValue, FilterNode, SortSpec } from '@/items/bases/types';
import { getTodayISO } from '@/lib/dateUtils';
import { devWarn } from '@/lib/config';
import { offlineDb, type OfflineBaseRow } from '@/sync/offlineDb';
import {
  createLocalRow,
  createLocalRows,
  deleteLocalRows,
  FULL_SYNC_ROW_LIMIT,
  flushAllBases,
  moveLocalRow,
  onRowsChanged,
  readLocalRows,
  restoreLocalRows,
  setLocalCells,
  storeServerRows,
  syncBase,
  trimRowCache,
  watchBase,
  type NewRowInput,
  type RowsChanged,
} from '@/sync/bases/baseRows';
import { useBaseDocStore } from './baseDocStore';
import { appendPage, flatGrid, WindowHolders, withTreePage, type WindowTreeRow } from './baseRowWindows';
import { useRelatedRowsStore } from './relatedRowsStore';

/** Rows per page of a window. */
export const WINDOW_PAGE = 200;

/** What a window shows: a filter, sorts and a search, and the groups the server orders it by (a grouped grid). The same signature is the same window. */
export interface WindowRequest {
  viewId?: string;
  filter?: FilterNode;
  sorts?: SortSpec[];
  search?: string;
  /** A grouped grid: the rows come ordered by these group keys first, and the window carries the group counts (`groups`). */
  groupBy?: WindowGroupBy[];
  /** An ungrouped grid that shows sub-rows: a base with sub-rows comes depth-first, without the sub-rows of the collapsed rows, and the window carries each row's place in the tree (`tree`). */
  tree?: { collapsed: string[] };
}

export function windowKey(request: WindowRequest): string {
  const key: unknown[] = [request.viewId ?? '', request.filter ?? null, request.sorts ?? [], (request.search ?? '').trim().toLowerCase()];
  if (request.groupBy && request.groupBy.length > 0) key.push(request.groupBy);
  if (request.tree) key.push({ tree: [...request.tree.collapsed].sort() });
  return JSON.stringify(key);
}

export interface RowWindow {
  request: WindowRequest;
  /** The loaded rows: lines `start` up to `start + rows.length` of the view (0 unless a jump moved the window). */
  rows: BaseRow[];
  start: number;
  /** The cursor of the next page, or null when every row is loaded. */
  next: unknown[] | null;
  /** How many rows match (capped at 100,001). */
  total: number;
  capped: boolean;
  status: 'loading' | 'ready' | 'error';
  loadingMore: boolean;
  /** True when the rows come from this device's cache because the server could not be reached. */
  offline: boolean;
  error?: string;
  /** A grouped window: the leaf groups of the whole view in its order with their counts (null when it is not grouped, or has too many groups). */
  groups?: WindowGroup[] | null;
  /** A window read in tree order: each loaded row's depth and whether sub-rows follow it (null when the rows came flat). */
  tree?: Record<string, WindowTreeRow> | null;
}

export interface OpenBase {
  workspace: string;
  status: 'loading' | 'ready' | 'error';
  error?: string;
  /** Whether every row is on this device (then `rows` holds them all and the views evaluate locally). */
  complete: boolean;
  /** Every row of a complete base, trashed ones too. */
  rows: Map<string, BaseRow>;
  rowCount: number;
  windows: Record<string, RowWindow>;
}

interface BaseRowsState {
  bases: Record<string, OpenBase>;
  openBase: (baseId: string, workspace: string, rowCount: number) => Promise<void>;
  closeBase: (baseId: string) => void;
  /** Starts (or restarts) the window of a request and loads its first page. */
  ensureWindow: (baseId: string, request: WindowRequest) => Promise<void>;
  /** A view starts showing the window of a request (and it is loaded); `dropsBehind` says it draws the window from its start. Pair with `releaseWindow`. */
  holdWindow: (baseId: string, request: WindowRequest, dropsBehind?: boolean) => Promise<void>;
  /** A view stops showing the window of a request; windows no view shows are dropped beyond a few recent ones. */
  releaseWindow: (baseId: string, request: WindowRequest, dropsBehind?: boolean) => void;
  /** Loads the next page of a window. */
  loadMore: (baseId: string, request: WindowRequest) => Promise<void>;
  /** Moves a window so that line `index` is loaded: the next page when it is close behind the loaded rows, otherwise the page at that offset (the rows before it are not read). */
  jumpTo: (baseId: string, request: WindowRequest, index: number) => Promise<void>;
  /** Drops the loaded pages of every window of a base and reads them again. */
  reloadWindows: (baseId: string) => void;
  createRow: (baseId: string, input?: NewRowInput) => Promise<BaseRow | null>;
  /** Creates several rows in one batch (a paste past the last row). */
  createRows: (baseId: string, inputs: NewRowInput[]) => Promise<BaseRow[]>;
  /** Writes cells; resolves to the clock they were written with ('' when the base is not open). */
  setCells: (baseId: string, changes: Record<string, Record<string, CellValue>>) => Promise<string>;
  deleteRows: (baseId: string, ids: string[]) => Promise<void>;
  restoreRows: (baseId: string, ids: string[]) => Promise<void>;
  moveRow: (baseId: string, id: string, order: string, parentRow?: string) => Promise<void>;
  applyChanged: (event: RowsChanged) => Promise<void>;
  reset: () => void;
}

const stopWatching = new Map<string, () => void>();
const windowHolders = new WindowHolders();
/** How many views hold a base open (the base view and every dashboard slice on it): it closes with the last one. */
const holders = new Map<string, number>();

/** Reads the server's changes again after a failed first sync, while the base is open (about every 1.5 s, eight times). */
function retryPull(baseId: string, workspace: string, rowCount: number, attempt: number): void {
  if (attempt >= 8) return;
  setTimeout(() => {
    if (!stopWatching.has(baseId)) return; // closed meanwhile
    syncBase(baseId, workspace, rowCount).then(
      () => undefined,
      () => retryPull(baseId, workspace, rowCount, attempt + 1),
    );
  }, 1500);
}

function evalContext(baseId: string): EvalContext | null {
  const doc = useBaseDocStore.getState().docs[baseId];
  return doc ? { doc, me: getCurrentUserId() ?? '', today: getTodayISO() } : null;
}

/** Rows of a base as a view shows them: live rows that match the filter and the search, in the view's order. */
export function evaluateRows(rows: Iterable<BaseRow>, baseId: string, request: WindowRequest): BaseRow[] {
  const ctx = evalContext(baseId);
  if (!ctx) return [];
  const needle = (request.search ?? '').trim().toLowerCase();
  const out: BaseRow[] = [];
  for (const row of rows) {
    if (row.deleted !== '') continue;
    if (request.filter && !matchesFilter(row, activeFilter(request.filter, ctx.doc), ctx)) continue;
    if (needle && !searchTextOf(row, ctx.doc).includes(needle)) continue;
    out.push(row);
  }
  return out.sort(rowComparator(request.sorts ?? [], ctx.doc));
}

function toRowQuery(baseId: string, request: WindowRequest, extra: Partial<RowQuery> = {}): RowQuery {
  const query: RowQuery = { today: getTodayISO(), ...extra };
  if (request.viewId) query.viewId = request.viewId;
  const doc = useBaseDocStore.getState().docs[baseId];
  if (request.filter) query.filter = doc ? activeFilter(request.filter, doc) : request.filter;
  if (request.sorts) query.sorts = request.sorts;
  if (request.search?.trim()) query.search = request.search.trim();
  if (request.tree) {
    query.tree = true;
    if (request.tree.collapsed.length > 0) query.collapsed = [...request.tree.collapsed].sort().slice(0, MAX_COLLAPSED);
  }
  return query;
}

/** The most collapsed rows a tree window sends (the server's limit). */
const MAX_COLLAPSED = 200;

/** A page of a window: a grouped window asks for its group order (and, with `counts`, the group counts); a tree window reads the tree order. */
async function fetchPage(baseId: string, request: WindowRequest, extra: Partial<RowQuery>, counts = false): Promise<WindowPage> {
  if (request.tree) return queryRowWindow(baseId, toRowQuery(baseId, request, extra));
  if (!request.groupBy || request.groupBy.length === 0) return { ...(await queryRows(baseId, toRowQuery(baseId, request, extra))), groups: null, tree: null };
  return queryRowWindow(baseId, { ...toRowQuery(baseId, request, extra), groupBy: request.groupBy, ...(counts ? { groupCounts: true } : {}) });
}

/** Where an open window of the same tree view with other collapsed rows starts (0 when there is none). */
function treeNeighbourStart(open: OpenBase, request: WindowRequest): number {
  if (!request.tree) return 0;
  const shape = windowKey({ ...request, tree: { collapsed: [] } });
  for (const w of Object.values(open.windows)) {
    if (w.request.tree && w.status === 'ready' && !w.offline && windowKey({ ...w.request, tree: { collapsed: [] } }) === shape) return w.start;
  }
  return 0;
}

const initialState = { bases: {} as Record<string, OpenBase> };

export const useBaseRowsStore = create<BaseRowsState>()(
  devtools(
    (set, get) => {
      const patchBase = (baseId: string, change: (open: OpenBase) => OpenBase) =>
        set((state) => {
          const open = state.bases[baseId];
          return open ? { bases: { ...state.bases, [baseId]: change(open) } } : state;
        }, false, 'patchBase');

      const patchWindow = (baseId: string, key: string, change: (w: RowWindow) => RowWindow) =>
        patchBase(baseId, (open) => {
          const current = open.windows[key];
          return current ? { ...open, windows: { ...open.windows, [key]: change(current) } } : open;
        });

      /** The cached rows of a base that cannot be reached, evaluated like the server would. */
      const fromCache = async (baseId: string, request: WindowRequest): Promise<BaseRow[]> => evaluateRows(await readLocalRows(baseId), baseId, request);

      return {
        ...initialState,

        openBase: async (baseId, workspace, rowCount) => {
          // A view mounted before its base is known (an empty id) has nothing to open: it would ask /api/bases//query.
          if (baseId === '') return;
          holders.set(baseId, (holders.get(baseId) ?? 0) + 1);
          if (get().bases[baseId]) return;
          set((state) => ({ bases: { ...state.bases, [baseId]: { workspace, status: 'loading', complete: false, rows: new Map(), rowCount, windows: {} } } }), false, 'openBase');
          stopWatching.get(baseId)?.();
          stopWatching.set(baseId, watchBase(baseId, workspace, () => get().reloadWindows(baseId)));
          try {
            // The device's copy first, so the base shows at once (and offline), then the server's changes.
            const cached = await readLocalRows(baseId);
            const state = await offlineDb.baseSync.get(baseId);
            if (state?.complete) {
              patchBase(baseId, (open) => ({ ...open, rows: new Map(cached.map((r) => [r.id, r])), complete: true, status: 'ready' }));
            }
            const result = await syncBase(baseId, workspace, rowCount).catch((error: unknown) => {
              // A base that fits on the device shows the device's copy when the server cannot answer (offline, or the base
              // was made here and has not reached the server yet) and tries again shortly.
              if (!state?.complete && rowCount > FULL_SYNC_ROW_LIMIT) throw error;
              devWarn('[bases] sync failed, showing the copy on this device', error);
              retryPull(baseId, workspace, rowCount, 0);
              return { complete: true };
            });
            const rows = result.complete ? await readLocalRows(baseId) : [];
            patchBase(baseId, (open) => ({ ...open, rows: new Map(rows.map((r) => [r.id, r])), complete: result.complete, status: 'ready' }));
          } catch (error) {
            patchBase(baseId, (open) => ({ ...open, status: 'error', error: error instanceof Error ? error.message : 'Could not open the base' }));
          }
        },

        closeBase: (baseId) => {
          const left = (holders.get(baseId) ?? 1) - 1;
          if (left > 0) {
            holders.set(baseId, left);
            return;
          }
          holders.delete(baseId);
          windowHolders.forget(baseId);
          stopWatching.get(baseId)?.();
          stopWatching.delete(baseId);
          set((state) => {
            const rest = { ...state.bases };
            delete rest[baseId];
            return { bases: rest };
          }, false, 'closeBase');
        },

        ensureWindow: async (baseId, request) => {
          const open = get().bases[baseId];
          if (!open || open.complete) return;
          const key = windowKey(request);
          if (open.windows[key]) return;
          // A row collapsed or expanded in a tree leaves the lines above it in place: the new window starts where the old one did.
          const start = treeNeighbourStart(open, request);
          const blank: RowWindow = { request, rows: [], start, next: null, total: 0, capped: false, status: 'loading', loadingMore: false, offline: false };
          patchBase(baseId, (o) => ({ ...o, windows: { ...o.windows, [key]: blank } }));
          try {
            const [page, count] = await Promise.all([fetchPage(baseId, request, start > 0 ? { limit: WINDOW_PAGE, offset: start } : { limit: WINDOW_PAGE }, true), countRows(baseId, toRowQuery(baseId, request))]);
            const stored = await storeServerRows(baseId, open.workspace, page.rows, { windowed: true });
            void trimRowCache(baseId);
            patchWindow(baseId, key, (w) => ({ ...w, rows: stored, next: page.next, total: count.count, capped: count.capped, status: 'ready', groups: page.groups, tree: withTreePage(null, stored, page.tree, stored) }));
          } catch (error) {
            const cached = await fromCache(baseId, request).catch(() => []);
            patchWindow(baseId, key, (w) => ({
              ...w,
              start: 0,
              rows: cached.slice(0, WINDOW_PAGE * 5),
              next: null,
              total: cached.length,
              status: cached.length > 0 ? 'ready' : 'error',
              offline: true,
              error: error instanceof Error ? error.message : 'Could not reach the server',
            }));
          }
        },

        holdWindow: async (baseId, request, dropsBehind = false) => {
          windowHolders.hold(baseId, windowKey(request), dropsBehind);
          await get().ensureWindow(baseId, request);
        },

        releaseWindow: (baseId, request, dropsBehind = false) => {
          const evict = windowHolders.release(baseId, windowKey(request), dropsBehind);
          if (evict.length === 0) return;
          patchBase(baseId, (o) => {
            const windows = { ...o.windows };
            for (const key of evict) delete windows[key];
            return { ...o, windows };
          });
        },

        loadMore: async (baseId, request) => {
          const open = get().bases[baseId];
          const key = windowKey(request);
          const w = open?.windows[key];
          if (!open || !w || !w.next || w.loadingMore || w.offline) return;
          patchWindow(baseId, key, (x) => ({ ...x, loadingMore: true }));
          try {
            const page = await fetchPage(baseId, request, { limit: WINDOW_PAGE, after: w.next });
            const stored = await storeServerRows(baseId, open.workspace, page.rows, { windowed: true });
            // A window that every view draws from its start (a flat grid) keeps the last WINDOW_MAX_ROWS rows; its start moves
            // with the rows dropped, so every row keeps its line and a scroll back up jumps to them again.
            const doc = useBaseDocStore.getState().docs[baseId];
            // A grouped window lays out its lines from the server's group counts; without them (too many groups) it keeps every row.
            const drops = (x: RowWindow) => windowHolders.dropsBehind(baseId, key) && flatGrid(doc, request, x.rows, Boolean(x.tree && page.tree)) && (!request.groupBy?.length || Boolean(x.groups));
            patchWindow(baseId, key, (x) => {
              const kept = appendPage(x.rows, x.start, stored, drops(x));
              return { ...x, ...kept, next: page.next, loadingMore: false, tree: withTreePage(x.tree, stored, page.tree, kept.rows) };
            });
          } catch (error) {
            devWarn('[bases] could not load more rows', error);
            patchWindow(baseId, key, (x) => ({ ...x, loadingMore: false, error: error instanceof Error ? error.message : 'Could not load more rows' }));
          }
        },

        jumpTo: async (baseId, request, index) => {
          const open = get().bases[baseId];
          const key = windowKey(request);
          const w = open?.windows[key];
          if (!open || !w || w.loadingMore || w.offline) return;
          const end = w.start + w.rows.length;
          if (index >= w.start && index < end) return;
          if (index >= end && index < end + WINDOW_PAGE && w.next) return get().loadMore(baseId, request);
          const offset = Math.max(0, index - WINDOW_PAGE / 2);
          patchWindow(baseId, key, (x) => ({ ...x, loadingMore: true }));
          try {
            const page = await fetchPage(baseId, request, { limit: WINDOW_PAGE, offset });
            const stored = await storeServerRows(baseId, open.workspace, page.rows, { windowed: true });
            patchWindow(baseId, key, (x) => ({ ...x, rows: stored, start: offset, next: page.next, loadingMore: false, error: undefined, tree: withTreePage(null, stored, page.tree, stored) }));
          } catch (error) {
            devWarn('[bases] could not jump to rows', error);
            patchWindow(baseId, key, (x) => ({ ...x, loadingMore: false, error: error instanceof Error ? error.message : 'Could not load those rows' }));
          }
        },

        // Refetches each open window in place: the rows on screen stay (no "Opening…", no lost scroll or selection)
        // until the fresh page replaces them, from the same start and for as many rows as were loaded (up to 500).
        reloadWindows: (baseId) => {
          const open = get().bases[baseId];
          if (!open || open.complete) return;
          for (const [key, w] of Object.entries(open.windows)) {
            if (w.status !== 'ready' || w.offline) {
              patchBase(baseId, (o) => {
                const windows = { ...o.windows };
                delete windows[key];
                return { ...o, windows };
              });
              void get().ensureWindow(baseId, w.request);
              continue;
            }
            const limit = Math.min(500, Math.max(WINDOW_PAGE, w.rows.length));
            void (async () => {
              try {
                const [page, count] = await Promise.all([
                  fetchPage(baseId, w.request, w.start > 0 ? { limit, offset: w.start } : { limit }, true),
                  countRows(baseId, toRowQuery(baseId, w.request)),
                ]);
                const stored = await storeServerRows(baseId, open.workspace, page.rows, { windowed: true });
                patchWindow(baseId, key, (x) => ({ ...x, rows: stored, next: page.next, total: count.count, capped: count.capped, error: undefined, groups: page.groups, tree: withTreePage(null, stored, page.tree, stored) }));
              } catch (error) {
                devWarn('[bases] could not refresh rows', error);
              }
            })();
          }
        },

        createRow: async (baseId, input) => {
          const open = get().bases[baseId];
          if (!open) return null;
          const row = await createLocalRow(baseId, open.workspace, input);
          return row;
        },

        createRows: async (baseId, inputs) => {
          const open = get().bases[baseId];
          return open ? createLocalRows(baseId, open.workspace, inputs) : [];
        },

        setCells: async (baseId, changes) => {
          const open = get().bases[baseId];
          return open ? setLocalCells(baseId, open.workspace, changes) : '';
        },

        deleteRows: async (baseId, ids) => {
          const open = get().bases[baseId];
          if (open) await deleteLocalRows(baseId, open.workspace, ids);
        },

        restoreRows: async (baseId, ids) => {
          const open = get().bases[baseId];
          if (open) await restoreLocalRows(baseId, open.workspace, ids);
        },

        moveRow: async (baseId, id, order, parentRow) => {
          const open = get().bases[baseId];
          if (open) await moveLocalRow(baseId, open.workspace, id, order, parentRow);
        },

        applyChanged: async (event) => {
          const open = get().bases[event.base];
          if (!open) return;
          if (event.ids === null) {
            if (open.complete) {
              const rows = await readLocalRows(event.base);
              patchBase(event.base, (o) => ({ ...o, rows: new Map(rows.map((r) => [r.id, r])) }));
            } else {
              get().reloadWindows(event.base);
            }
            return;
          }
          const fresh = (await offlineDb.baseRows.bulkGet(event.ids)).filter((r): r is OfflineBaseRow => r !== undefined);
          patchBase(event.base, (o) => {
            if (o.complete) {
              const rows = new Map(o.rows);
              for (const row of fresh) rows.set(row.id, row);
              return { ...o, rows };
            }
            // A window shows what it loaded: a changed row is replaced in place, a trashed row leaves, and a new row joins the end of an unfiltered, unsorted window that holds every row.
            const byId = new Map(fresh.map((r) => [r.id, r]));
            const windows: Record<string, RowWindow> = {};
            for (const [key, w] of Object.entries(o.windows)) {
              let rows = w.rows.flatMap((r) => {
                const next = byId.get(r.id);
                if (!next) return [r];
                return next.deleted === '' ? [next] : [];
              });
              const plain = !w.request.filter && (w.request.sorts ?? []).length === 0 && !(w.request.search ?? '').trim();
              if (plain && w.next === null && w.start === 0) {
                const known = new Set(rows.map((r) => r.id));
                const added = fresh.filter((r) => !known.has(r.id) && r.deleted === '');
                if (added.length > 0) rows = [...rows, ...added].sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
              }
              windows[key] = { ...w, rows, total: w.total + (rows.length - w.rows.length) };
            }
            return { ...o, windows };
          });
        },

        reset: () => {
          holders.clear();
          windowHolders.clear();
          for (const stop of stopWatching.values()) stop();
          stopWatching.clear();
          set(initialState, false, 'reset');
        },
      };
    },
    { name: 'BaseRowsStore' },
  ),
);

/** Follows the row sync: rows changed on this device or read from the server update the open bases. Returns the function that stops following. */
export function connectBaseRows(): () => void {
  void flushAllBases(); // operations queued by an earlier session or while offline
  return onRowsChanged((event) => {
    void useBaseRowsStore.getState().applyChanged(event);
    // A renamed row must not keep its old title in the relation cells that show it.
    useRelatedRowsStore.getState().refresh(event.base, event.ids);
  });
}
