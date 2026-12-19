/**
 * @file useSmartCounts.ts
 * @description Keeps the counts of some smart folders current: one batched request when the set changes, again 2 s after item or task events in the workspace and when the window gets focus. The counts live in the counts store, so every place that shows one agrees.
 * Used by: the sidebar section and the Drive rows.
 */
import { useEffect, useRef } from 'react';
import type { SmartCountEntry } from '@/api/smartApi';
import { useSmartCountsStore } from './smartCountsStore';
import { useWorkspaceStore } from './workspaceStore';
import { syncEngine } from '@/sync/engine';

export const COUNT_REFRESH_MS = 2000;

/** Wants the counts of these entries (up to 30 at a time). */
export function useSmartCounts(entries: readonly SmartCountEntry[]): void {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const key = entries.map((e) => e.key).join(',');
  const wanted = useRef(entries);
  useEffect(() => {
    wanted.current = entries;
  });

  useEffect(() => {
    if (!workspace || key === '') return;
    const ask = () => {
      const batch = wanted.current.slice(0, 30);
      void useSmartCountsStore.getState().refresh(workspace, [...batch]).catch(() => undefined);
    };
    ask();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(ask, COUNT_REFRESH_MS);
    };
    const stop = syncEngine.subscribe((event) => {
      if (event.type === 'items-changed' || event.type === 'tasks-changed') later();
    });
    window.addEventListener('focus', later);
    return () => {
      clearTimeout(timer);
      stop();
      window.removeEventListener('focus', later);
    };
  }, [workspace, key]);
}
