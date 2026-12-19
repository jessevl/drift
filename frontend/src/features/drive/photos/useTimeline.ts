/**
 * @file useTimeline.ts
 * @description The Photos timeline's data: a window of consecutive pages (older ones appended, newer ones prepended), a jump to a month or day that replaces the window, "back to latest", and the unfiltered first page kept on the device so reopening Photos shows photos before the server has answered. Stale answers (an old filter, an overtaken jump) are dropped.
 * Based on the listing cache pattern of stores/listingCache.ts
 *
 * Used by: PhotosView.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchMedia, type MediaPage, type MediaSearch } from "@/api/mediaApi";
import type { Item } from "@/items/types";
import {
  readCachedListing,
  writeCachedListing,
  type CachedListing,
} from "@/stores/listingCache";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { localTaken } from "./photoFacts";

/** The cache record that holds the unfiltered first page (the listing cache keys by folder; Photos has none). */
const CACHE_FOLDER = "@photos";
const CACHE_VARIANT = "timeline";

/**
 * The unfiltered first page per workspace, in memory. It is read from the device as soon as the workspace is known, long
 * before Photos opens, so the first render of a reopened timeline already holds its rows (no IndexedDB round trip and
 * second render after the click), and it is refreshed by every first page the server sends.
 */
const warm = new Map<string, CachedListing>();

function warmUp(workspace: string | null): void {
  if (!workspace || warm.has(workspace)) return;
  void readCachedListing(workspace, CACHE_FOLDER, CACHE_VARIANT).then(
    (cached) => {
      if (cached && !warm.has(workspace)) warm.set(workspace, cached);
    },
  );
}
warmUp(useWorkspaceStore.getState().currentWorkspaceId);
useWorkspaceStore.subscribe((state, previous) => {
  if (state.currentWorkspaceId !== previous.currentWorkspaceId)
    warmUp(state.currentWorkspaceId);
});

export interface TimelineWindow {
  /** Consecutive photos, newest first. */
  items: Item[];
  /** Continues toward older photos; null when the oldest is loaded. */
  olderCursor: string | null;
  /** Continues toward newer photos; null when the newest is loaded. */
  newerCursor: string | null;
}

const EMPTY: TimelineWindow = {
  items: [],
  olderCursor: null,
  newerCursor: null,
};

/** Adds an older page below the window. Photos already in the window are skipped. */
export function appendOlder(
  window: TimelineWindow,
  page: Pick<MediaPage, "items" | "nextCursor">,
): TimelineWindow {
  const known = new Set(window.items.map((item) => item.id));
  return {
    ...window,
    items: [
      ...window.items,
      ...page.items.filter((item) => !known.has(item.id)),
    ],
    olderCursor: page.nextCursor,
  };
}

/** Adds a newer page above the window (the page is newest first, like the window). */
export function prependNewer(
  window: TimelineWindow,
  page: Pick<MediaPage, "items" | "prevCursor">,
): TimelineWindow {
  const known = new Set(window.items.map((item) => item.id));
  return {
    ...window,
    items: [
      ...page.items.filter((item) => !known.has(item.id)),
      ...window.items,
    ],
    newerCursor: page.prevCursor,
  };
}

/**
 * Whether a capture time lies inside the loaded window, or beyond one of its ends that is the real end of the timeline
 * (then nothing more could be loaded there). Times compare as the database strings they are.
 */
export function windowCovers(
  items: readonly Pick<Item, "takenAt" | "takenLocal">[],
  at: string,
  newestLoaded: boolean,
  oldestLoaded: boolean,
): boolean {
  const first = items[0];
  const last = items[items.length - 1];
  const newest = first && localTaken(first);
  const oldest = last && localTaken(last);
  if (newest === undefined || oldest === undefined) return false;
  if (at > newest) return newestLoaded;
  if (at < oldest) return oldestLoaded;
  return true;
}

export interface Timeline extends TimelineWindow {
  /** Nothing to show yet: the first page is on its way and there is no cached copy. */
  loading: boolean;
  /** A page failed; `retry` asks again. */
  failed: boolean;
  /** A jump or reload is in flight (the old window stays on screen meanwhile). */
  busy: boolean;
  /** The window starts at a jump target, so newer photos exist above it. */
  jumped: boolean;
  loadOlder: () => void;
  loadNewer: () => void;
  /** `YYYY-MM` or `YYYY-MM-DD`. */
  jump: (at: string) => void;
  backToLatest: () => void;
  /** Drops photos from the window (they were trashed here). */
  removeItems: (ids: readonly string[]) => void;
  /** Puts photos back into the window at their place by capture time (an undo), before the server has answered. */
  restoreItems: (items: readonly Item[]) => void;
  /** Swaps one photo's row for a newer one (a restored version); a photo outside the window is ignored. */
  patchItem: (item: Item) => void;
  retry: () => void;
}

interface State extends TimelineWindow {
  /** `workspace|filter` the state belongs to; a different key means it is stale and reads as empty. */
  key: string;
  loading: boolean;
  failed: boolean;
  busy: boolean;
}

const INITIAL: State = {
  ...EMPTY,
  key: "",
  loading: true,
  failed: false,
  busy: true,
};

export function useTimeline(
  workspace: string | null,
  /** What narrows the timeline (items/photoQuery.ts builds it; memoized by the caller). */
  search: MediaSearch,
): Timeline {
  const key = `${workspace ?? ""}|${JSON.stringify(search)}`;
  // The unfiltered timeline is the one kept on the device.
  const plain = search.filter === "all" && !search.q && !search.person;
  const [raw, setState] = useState<State>(() => {
    const cached =
      plain && workspace ? warm.get(workspace) : undefined;
    return cached
      ? {
          ...EMPTY,
          items: cached.rows,
          olderCursor: cached.cursor,
          key,
          loading: false,
          failed: false,
          busy: true,
        }
      : INITIAL;
  });
  const state: State = raw.key === key ? raw : { ...INITIAL, key };
  /** Every reset or jump starts a new generation; answers of an older one are ignored. */
  const generation = useRef(0);
  const inFlight = useRef({ older: false, newer: false });
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  });

  const loadFirst = useCallback(
    (useCache: boolean) => {
      const mine = ++generation.current;
      // Until the answer lands, the old window is still on screen with its old cursors: loading more from them
      // would append pages that do not belong to the new window (out of order), so both directions wait.
      inFlight.current = { older: true, newer: true };
      if (!workspace) {
        inFlight.current = { older: false, newer: false };
        return;
      }
      if (useCache && plain) {
        void readCachedListing(workspace, CACHE_FOLDER, CACHE_VARIANT).then(
          (cached) => {
            if (!cached || generation.current !== mine) return;
            setState((s) =>
              s.key === key && s.items.length > 0
                ? s
                : {
                    ...EMPTY,
                    items: cached.rows,
                    olderCursor: cached.cursor,
                    key,
                    loading: false,
                    failed: false,
                    busy: true,
                  },
            );
          },
        );
      }
      fetchMedia({ workspace, ...search })
        .then((page) => {
          if (generation.current !== mine) return;
          inFlight.current = { older: false, newer: false };
          setState({
            key,
            items: page.items,
            olderCursor: page.nextCursor,
            newerCursor: null,
            loading: false,
            failed: false,
            busy: false,
          });
          if (plain) {
            const first = {
              rows: page.items,
              cursor: page.nextCursor,
              etag: "",
            };
            warm.set(workspace, first);
            void writeCachedListing(
              workspace,
              CACHE_FOLDER,
              CACHE_VARIANT,
              first,
            );
          }
        })
        .catch(() => {
          if (generation.current !== mine) return;
          inFlight.current = { older: false, newer: false };
          setState((s) => ({
            ...(s.key === key ? s : { ...INITIAL, key }),
            loading: false,
            failed: true,
            busy: false,
          }));
        });
    },
    [workspace, search, key, plain],
  );

  // A new workspace or filter starts over; the stale state reads as empty until the first page arrives.
  useEffect(() => {
    loadFirst(true);
  }, [loadFirst]);

  const loadOlder = useCallback(() => {
    const cursor = latest.current.olderCursor;
    if (
      !workspace ||
      !cursor ||
      latest.current.key !== key ||
      inFlight.current.older
    )
      return;
    const mine = generation.current;
    inFlight.current.older = true;
    fetchMedia({ workspace, ...search, cursor })
      .then((page) => {
        if (generation.current === mine)
          setState((s) =>
            s.key === key ? { ...s, ...appendOlder(s, page) } : s,
          );
      })
      .catch(() => {
        if (generation.current === mine)
          setState((s) => (s.key === key ? { ...s, failed: true } : s));
      })
      .finally(() => {
        if (generation.current === mine) inFlight.current.older = false;
      });
  }, [workspace, search, key]);

  const loadNewer = useCallback(() => {
    const cursor = latest.current.newerCursor;
    if (
      !workspace ||
      !cursor ||
      latest.current.key !== key ||
      inFlight.current.newer
    )
      return;
    const mine = generation.current;
    inFlight.current.newer = true;
    fetchMedia({ workspace, ...search, cursor, dir: "newer" })
      .then((page) => {
        if (generation.current === mine)
          setState((s) =>
            s.key === key ? { ...s, ...prependNewer(s, page) } : s,
          );
      })
      .catch(() => {
        if (generation.current === mine)
          setState((s) => (s.key === key ? { ...s, failed: true } : s));
      })
      .finally(() => {
        if (generation.current === mine) inFlight.current.newer = false;
      });
  }, [workspace, search, key]);

  const jump = useCallback(
    (at: string) => {
      if (!workspace) return;
      const mine = ++generation.current;
      inFlight.current = { older: true, newer: true }; // see loadFirst: the old window's cursors must not load pages
      setState((s) => ({
        ...(s.key === key ? s : { ...INITIAL, key }),
        busy: true,
        failed: false,
      }));
      fetchMedia({ workspace, ...search, at })
        .then((page) => {
          if (generation.current !== mine) return;
          inFlight.current = { older: false, newer: false };
          setState({
            key,
            items: page.items,
            olderCursor: page.nextCursor,
            newerCursor: page.prevCursor,
            loading: false,
            failed: false,
            busy: false,
          });
        })
        .catch(() => {
          if (generation.current !== mine) return;
          inFlight.current = { older: false, newer: false };
          setState((s) => ({ ...s, failed: true, busy: false }));
        });
    },
    [workspace, search, key],
  );

  const backToLatest = useCallback(() => {
    setState((s) => ({ ...s, busy: true }));
    loadFirst(false);
  }, [loadFirst]);
  const removeItems = useCallback((ids: readonly string[]) => {
    const gone = new Set(ids);
    setState((s) => ({
      ...s,
      items: s.items.filter((item) => !gone.has(item.id)),
    }));
  }, []);
  const restoreItems = useCallback((back: readonly Item[]) => {
    setState((s) => {
      const known = new Set(s.items.map((item) => item.id));
      const items = [...s.items, ...back.filter((item) => !known.has(item.id))];
      // Newest first by local capture time, the order the server lists them in.
      items.sort((a, b) => (localTaken(a) < localTaken(b) ? 1 : localTaken(a) > localTaken(b) ? -1 : 0));
      return { ...s, items };
    });
  }, []);
  const patchItem = useCallback((next: Item) => {
    setState((s) => (s.items.some((item) => item.id === next.id) ? { ...s, items: s.items.map((item) => (item.id === next.id ? next : item)) } : s));
  }, []);
  const retry = useCallback(() => {
    if (latest.current.items.length === 0) {
      setState((s) => ({ ...s, failed: false, busy: true }));
      loadFirst(false);
    } else {
      setState((s) => ({ ...s, failed: false }));
      loadOlder();
      loadNewer();
    }
  }, [loadFirst, loadOlder, loadNewer]);

  return {
    items: state.items,
    olderCursor: state.olderCursor,
    newerCursor: state.newerCursor,
    loading: state.loading,
    failed: state.failed,
    busy: state.busy,
    jumped: state.newerCursor !== null,
    loadOlder,
    loadNewer,
    jump,
    backToLatest,
    removeItems,
    restoreItems,
    patchItem,
    retry,
  };
}
