/**
 * @file syncHintText.ts
 * @description The wording of the sync state, one for the whole app: the sync dot's name, tooltip and announcement, and the phone's offline pill ("Offline · 3 changes waiting").
 * Used by: AppSyncDot, PhoneOfflinePill, SyncHint.
 */
import type { SyncDisplayState } from '@/stores/syncStore';

/** "1 change waiting", "3 changes waiting". */
function waiting(count: number): string {
  return `${count} ${count === 1 ? 'change' : 'changes'} waiting`;
}

export function syncHintText(state: SyncDisplayState, pendingCount: number): string {
  switch (state) {
    case 'offline':
      return pendingCount > 0 ? `Offline · ${waiting(pendingCount)}` : 'Offline';
    case 'error':
      return 'Sync problem';
    case 'syncing':
      return 'Syncing';
    case 'pending':
      return waiting(pendingCount);
    case 'synced':
      return 'Synced';
  }
}
