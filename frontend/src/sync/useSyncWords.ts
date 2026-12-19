/**
 * @file useSyncWords.ts
 * @description The sync state the words say: the store's state, except that online, changes that wait to go up are said to wait only once one has waited about a second. Every action puts a change in the queue for the half second it takes to go out, and the words would flash "1 change waiting" (and read it out) after each one. Offline the count is said at once, and once the words said changes were waiting they keep saying so until the queue is empty, so "Synced" follows only a waiting that was said.
 * The dot's own `data-state` keeps following the store (the e2e helpers wait on it); only its words, the status hint and the phone pill wait.
 * Used by: AppSyncDot, SyncHint.
 */
import { useEffect, useState } from 'react';
import { computeSyncDisplayState, useSyncStore, type SyncDisplayState } from '@/stores/syncStore';

/** How long, online, a change waits before the words say so. */
const WAITING_WORDS_MS = 1000;

/** Whether the words say changes are waiting: at once offline, after `WAITING_WORDS_MS` online, until the queue is empty. Set from the store's subscription and a timer, not in an effect body. */
function useWaitingSaid(): boolean {
  const [said, setSaid] = useState(() => {
    const state = useSyncStore.getState();
    return state.pendingCount > 0 && !state.isOnline;
  });

  useEffect(() => {
    // What the words say, as this subscription last set it (setSaid with the same value does nothing).
    let shown = false;
    let timer: number | undefined;
    const show = (value: boolean) => {
      shown = value;
      setSaid(value);
    };
    const follow = (state: { isOnline: boolean; pendingCount: number }) => {
      if (state.pendingCount === 0) {
        window.clearTimeout(timer);
        timer = undefined;
        show(false);
        return;
      }
      if (shown) return;
      if (!state.isOnline) {
        window.clearTimeout(timer);
        timer = undefined;
        show(true);
        return;
      }
      timer ??= window.setTimeout(() => {
        timer = undefined;
        if (useSyncStore.getState().pendingCount > 0) show(true);
      }, WAITING_WORDS_MS);
    };
    follow(useSyncStore.getState());
    const unsubscribe = useSyncStore.subscribe(follow);
    return () => {
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, []);

  return said;
}

/** The state and the count the words use. */
export function useSyncWords(): { state: SyncDisplayState; pendingCount: number } {
  const isOnline = useSyncStore((s) => s.isOnline);
  const errors = useSyncStore((s) => s.errors);
  const isSyncing = useSyncStore((s) => s.isSyncing);
  const pendingCount = useSyncStore((s) => s.pendingCount);
  const waitingSaid = useWaitingSaid();
  const state = computeSyncDisplayState({ isOnline, errors, isSyncing, pendingCount });
  return { state: state === 'pending' && !waitingSaid ? 'synced' : state, pendingCount };
}
