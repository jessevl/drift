/**
 * @file SyncHint.tsx
 * @description The small "Synced / Syncing / Offline / n changes waiting" hint. The stage hint pills place it.
 *
 * Used by: the app shell.
 */
import { syncHintText } from './syncHintText';
import { useSyncWords } from './useSyncWords';

/** Online, "n changes waiting" shows only once a change has waited a second. */
export function SyncHint() {
  const { state, pendingCount } = useSyncWords();
  return (
    <span role="status" aria-live="polite" data-sync-state={state}>
      {syncHintText(state, pendingCount)}
    </span>
  );
}
