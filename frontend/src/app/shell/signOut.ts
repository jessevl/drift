/**
 * @file signOut.ts
 * @description Signs the user out and removes the open workspace's data from the device: the sync copy, the cached listings, the undo history of its bases, unsaved page drafts, and the files kept for offline use.
 * Based on planneer@a73f6b2:frontend/src/components/layout/UnifiedSidebar.tsx (the account section)
 *
 * Used by: Settings, Account and the phone's More menu.
 */
import { resetSuiteApps } from '@frameer/shell/suiteApps';
import { clearDeviceFiles } from '@/offline/deviceDeps';
import { useAuthStore } from '@/stores/authStore';
import { clearCachedListings } from '@/stores/listingCache';
import { clearUndoLog } from '@/stores/undoLog';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { syncEngine } from '@/sync/engine';
import { clearAllDrafts } from '@/sync/pageDraft';

export async function signOut(): Promise<void> {
  const workspace = useWorkspaceStore.getState().currentWorkspaceId;
  await syncEngine.clearWorkspace().catch(() => undefined);
  if (workspace) await clearCachedListings(workspace); // the listings on the device are private data too
  if (workspace) await clearUndoLog(workspace); // and so is the undo history of its bases, which holds cell values
  clearAllDrafts(); // page contents typed but not yet saved are private data too
  await clearDeviceFiles().catch(() => undefined); // so are the downloaded files
  resetSuiteApps(); // the next person signs in to a fresh list
  useAuthStore.getState().logout();
}
