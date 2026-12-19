/**
 * @file AppSyncDot.tsx
 * @description Drift's sync indicator, the suite's SyncDot fed by the sync store: it sits right after the title in the docked bar and the phone bar, and says the state in the app's one wording (`syncHintText`: "Synced", "Syncing", "3 changes waiting", "Offline · 3 changes waiting", "Sync problem"); on a phone its announcement is the one read out for the offline pill too. Changes that wait for the network read as `waiting`, a sync running as `syncing`; online, the words say changes are waiting only after a second (`useSyncWords`), so an action's change going out does not flash them.
 * Home's sync pill shows the same state with the words beside it.
 * Used by: the docked bar and the phone header.
 */
import { SyncDot, type SyncState } from '@frameer/shell/SyncDot';
import { computeSyncDisplayState, useSyncStore, type SyncDisplayState } from '@/stores/syncStore';
import { syncHintText } from './syncHintText';
import { useSyncWords } from './useSyncWords';

function dotState(state: SyncDisplayState): SyncState {
  return state === 'pending' ? 'waiting' : state;
}

export function AppSyncDot() {
  const isOnline = useSyncStore((s) => s.isOnline);
  const errors = useSyncStore((s) => s.errors);
  const isSyncing = useSyncStore((s) => s.isSyncing);
  const pendingCount = useSyncStore((s) => s.pendingCount);
  const state = computeSyncDisplayState({ isOnline, errors, isSyncing, pendingCount });
  // The dot follows the store; its words say "waiting" only once a change has waited a second online.
  const words = useSyncWords();
  return <SyncDot state={dotState(state)} label={syncHintText(words.state, words.pendingCount)} />;
}
