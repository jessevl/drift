/**
 * @file useDuplicates.ts
 * @description The Duplicates view's data: the groups of the chosen tab, paged; the counts of the three tabs; and the actions (keep one, keep several, "not duplicates", keep all suggested), each of which removes the group at once, refreshes the counts, and offers an Undo that brings the trashed copies back.
 * Used by: DuplicatesView.
 */
import { useDuplicateCountStore } from '@/stores/duplicateCountStore';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  dismissPhotos,
  fetchDuplicateSummary,
  fetchDuplicates,
  fetchPhotoGroups,
  keepOneDuplicate,
  keepPhoto,
  type DuplicateGroup,
  type DuplicateKind,
  type DuplicateSummary,
  type PhotoFacts,
} from '@/api/browseApi';
import type { Item } from '@/items/types';
import { countLabel } from '@/lib/format';
import { useItemsStore } from '@/stores/itemsStore';
import { addUndoToast } from '@/items/actions/toastUndo';
import { toastError } from '@frameer/components';
import { syncSettled } from '@/lib/syncSettled';

/** A group of any tab, in the one shape the cards draw. */
export interface GroupView {
  key: string;
  kind: DuplicateKind;
  items: Item[];
  facts: (PhotoFacts | undefined)[];
  suggested: string;
  /** Files in the group when the page showed only the first few (identical groups). */
  total: number;
  /** The blob of an identical group; '' otherwise. */
  blob: string;
}

const fromIdentical = (g: DuplicateGroup): GroupView => ({ key: g.blob, kind: 'identical', items: g.items, facts: g.items.map(() => undefined), suggested: g.suggested, total: g.count, blob: g.blob });

export interface DuplicatesState {
  groups: GroupView[] | null;
  hasMore: boolean;
  failed: boolean;
  summary: DuplicateSummary | null;
  loadMore: () => void;
  expand: (group: GroupView) => void;
  /** Keeps these photos of the group and trashes the rest. */
  keep: (group: GroupView, keepIds: readonly string[]) => Promise<void>;
  dismiss: (group: GroupView) => Promise<void>;
  keepAllSuggested: () => Promise<void>;
  busy: boolean;
}

/** `kind` is null until the page knows which tab to open on (the counts decide): then only the counts load. */
export function useDuplicates(workspace: string | null, kind: DuplicateKind | null): DuplicatesState {
  const [loaded, setLoaded] = useState<{ key: string; groups: GroupView[]; cursor: string | null } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [summary, setSummary] = useState<DuplicateSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const key = `${workspace ?? ''}|${kind}`;
  const current = useRef(key);
  useEffect(() => {
    current.current = key;
  });

  const page = useCallback(
    async (cursor?: string): Promise<{ groups: GroupView[]; cursor: string | null }> => {
      if (!workspace || kind === null) return { groups: [], cursor: null };
      if (kind === 'identical') {
        const result = await fetchDuplicates(workspace, cursor);
        return { groups: result.groups.map(fromIdentical), cursor: result.nextCursor };
      }
      const result = await fetchPhotoGroups(workspace, kind, cursor);
      return {
        groups: result.groups.map((g) => ({ key: g.id, kind, items: g.items, facts: g.facts, suggested: g.suggested, total: g.count, blob: '' })),
        cursor: result.nextCursor,
      };
    },
    [workspace, kind],
  );

  // The pane's Duplicates row follows what this view counted (the server's row figure is cached).
  useEffect(() => {
    if (summary && !summary.capped) useDuplicateCountStore.getState().set(summary.identical.groups + summary.same.groups + summary.similar.groups);
  }, [summary]);

  const refreshSummary = useCallback(() => {
    if (workspace) fetchDuplicateSummary(workspace).then(setSummary, () => undefined);
  }, [workspace]);
  /** The tab's count moves with the action at once (Keep: down, Undo: up); the server's summary reconciles it a moment later. */
  const bumpSummary = (delta: number) =>
    setSummary((s) => (kind && s ? { ...s, [kind]: { ...s[kind], groups: Math.max(0, s[kind].groups + delta) } } : s));

  useEffect(() => {
    if (!workspace || kind === null) return undefined;
    let live = true;
    page().then(
      (first) => {
        if (!live) return;
        setLoaded({ key, groups: first.groups, cursor: first.cursor });
        setFailed(null);
      },
      () => live && setFailed(key),
    );
    return () => {
      live = false;
    };
  }, [workspace, kind, key, page]);
  useEffect(() => {
    refreshSummary();
  }, [refreshSummary]);

  const mine = loaded?.key === key ? loaded : null;
  const update = (change: (groups: GroupView[]) => GroupView[]) =>
    setLoaded((state) => (state && state.key === current.current ? { ...state, groups: change(state.groups) } : state));

  const loadMore = useCallback(() => {
    const cursor = mine?.cursor;
    if (!cursor) return;
    page(cursor).then(
      (next) => setLoaded((state) => (state && state.key === current.current ? { key: state.key, groups: [...state.groups, ...next.groups], cursor: next.cursor } : state)),
      () => toastError('Could not load more duplicates'),
    );
  }, [mine?.cursor, page]);

  const expand = useCallback(
    (group: GroupView) => {
      if (!workspace || !group.blob) return;
      fetchDuplicates(workspace, undefined, group.blob)
        .then((result) => {
          const full = result.groups[0];
          if (full) update((groups) => groups.map((g) => (g.key === group.key ? fromIdentical(full) : g)));
        })
        .catch(() => toastError('Could not load the copies'));
    },
    [workspace],
  );

  /** `gone` are the groups the action took out of the list, each with the place it had: Undo (the toast or ⌘Z) puts them back at once, before the server has restored the copies. */
  const offerUndo = (trashed: readonly string[], gone: readonly { group: GroupView; index: number }[]) => {
    const undo = () => {
      update((groups) => {
        const next = groups.filter((g) => !gone.some((x) => x.group.key === g.key));
        for (const { group, index } of [...gone].sort((a, b) => a.index - b.index)) next.splice(Math.min(index, next.length), 0, group);
        return next;
      });
      bumpSummary(gone.length);
      void Promise.all(trashed.map((id) => useItemsStore.getState().restoreItem(id)))
        .then(() => syncSettled())
        .then(() => refreshSummary())
        .catch(() => toastError('Could not restore the copies'));
    };
    addUndoToast({ message: `Moved ${countLabel(trashed.length, 'copy', 'copies')} to the trash`, undo });
  };

  const trashFor = async (group: GroupView, keepIds: readonly string[]): Promise<string[]> => {
    const first = keepIds[0];
    if (!first) return [];
    if (group.kind === 'identical') return keepOneDuplicate(first);
    const others = group.items.map((i) => i.id).filter((id) => !keepIds.includes(id));
    return keepPhoto(first, others);
  };

  const keep = async (group: GroupView, keepIds: readonly string[]) => {
    try {
      const trashed = await trashFor(group, keepIds);
      const index = Math.max(0, mine?.groups.findIndex((g) => g.key === group.key) ?? 0);
      update((groups) => groups.filter((g) => g.key !== group.key));
      bumpSummary(-1);
      offerUndo(trashed, [{ group, index }]);
      refreshSummary();
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'Could not remove the copies');
    }
  };

  const dismiss = async (group: GroupView) => {
    if (!workspace) return;
    try {
      await dismissPhotos(workspace, group.items.map((i) => i.id));
      update((groups) => groups.filter((g) => g.key !== group.key));
      refreshSummary();
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'Could not save that');
    }
  };

  const keepAllSuggested = async () => {
    if (!workspace) return;
    setBusy(true);
    try {
      // Every page of the tab, then each group keeps its suggested copy.
      const everything: GroupView[] = [...(mine?.groups ?? [])];
      let cursor = mine?.cursor ?? null;
      while (cursor) {
        const next = await page(cursor);
        everything.push(...next.groups);
        cursor = next.cursor;
      }
      const trashed: string[] = [];
      for (const group of everything) {
        const keepId = group.suggested || group.items[0]?.id;
        if (keepId) trashed.push(...(await trashFor(group, [keepId])));
      }
      setLoaded((state) => (state ? { ...state, groups: [], cursor: null } : state));
      bumpSummary(-everything.length);
      if (trashed.length > 0) offerUndo(trashed, everything.map((group, index) => ({ group, index })));
      refreshSummary();
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'Could not remove the copies');
    } finally {
      setBusy(false);
    }
  };

  return { groups: mine?.groups ?? null, hasMore: mine?.cursor != null, failed: failed === key, summary, loadMore, expand, keep, dismiss, keepAllSuggested, busy };
}
