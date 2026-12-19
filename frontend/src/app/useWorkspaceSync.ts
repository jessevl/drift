/**
 * @file useWorkspaceSync.ts
 * @description Keeps the sync engine and the data stores running for the open workspace: starts the sync store, connects the items, drive and tasks stores, starts realtime and loads the workspace (the device's copy first, then the server's changes once realtime is confirmed). Switching workspace tears it down and starts again.
 * Based on planneer@a73f6b2:frontend/src/routes/__root.tsx (the sync initialization effects)
 *
 * Used by: the app shell.
 */
import { useEffect } from 'react';
import { toastError } from '@frameer/components';
import { connectBaseDocs, useBaseDocStore } from '@/stores/baseDocStore';
import { useDriveStore, connectDriveStore } from '@/stores/driveStore';
import { connectItemsStore, useItemsStore } from '@/stores/itemsStore';
import { useItemStateStore } from '@/stores/itemStateStore';
import { connectSmartDocs, useSmartDocStore } from '@/stores/smartDocStore';
import { useTaskSavedViewsStore } from '@/stores/taskSavedViewsStore';
import { startCompassFeatures } from '@/stores/compassStore';
import { useDismissedNoticesStore } from '@/stores/dismissedNoticesStore';
import { useSmartPrefsStore } from '@/stores/smartPrefsStore';
import { connectTaskListDocs, useTaskListDocStore } from '@/stores/taskListDocStore';
import { useSyncStore } from '@/stores/syncStore';
import { connectTasksStore, useTasksStore } from '@/stores/tasksStore';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { syncEngine } from '@/sync/engine';

/**
 * The base rows store (evaluation, row sync, offline row queue) is only needed once a base is open or rows are queued, so it loads
 * after the first paint instead of weighing on the entry chunk. Its row-queue flush still runs at every boot.
 */
let baseRowsModule: typeof import('@/stores/baseRowsStore') | null = null;
function connectBaseRowsLazily(): () => void {
  let stop = () => {};
  let cancelled = false;
  void import('@/stores/baseRowsStore').then((module) => {
    baseRowsModule = module;
    if (!cancelled) stop = module.connectBaseRows();
  });
  return () => {
    cancelled = true;
    stop();
  };
}
function resetBaseRowsIfLoaded(): void {
  baseRowsModule?.useBaseRowsStore.getState().reset();
}

export function useWorkspaceSync(): void {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspaceId);

  useEffect(() => {
    if (!workspaceId) return;
    let current = true;
    // The AI features Compass allows are read here too, with the person's choice to hide AI text (users.preferences).
    const stops = [connectItemsStore(), connectDriveStore(), connectTasksStore(), connectTaskListDocs(), connectBaseDocs(), connectBaseRowsLazily(), connectSmartDocs(), startCompassFeatures()];
    useItemsStore.getState().setLoading(true);
    useTasksStore.getState().setLoading(true);
    void useItemStateStore.getState().load(workspaceId);
    void useSmartPrefsStore.getState().load();
    void useDismissedNoticesStore.getState().load();
    void useTaskSavedViewsStore.getState().load();

    useSyncStore
      .getState()
      .initialize()
      .then(() => {
        if (!current) return;
        // Realtime first: the load shows the device's copy at once and fetches from the server once the subscriptions are
        // confirmed, so a change made meanwhile on another device is in the fetch or arrives as an event.
        syncEngine.setWorkspace(workspaceId);
        syncEngine.startRealtime();
        return syncEngine.load(workspaceId);
      })
      .catch((error: unknown) => {
        useItemsStore.getState().setLoading(false);
        useTasksStore.getState().setLoading(false);
        toastError(error instanceof Error ? `Could not load your workspace: ${error.message}` : 'Could not load your workspace');
      });

    return () => {
      current = false;
      for (const stop of stops) stop();
      syncEngine.stopRealtime();
      // A load still in flight for this workspace then emits nothing into the next one's stores.
      syncEngine.setWorkspace(null);
      useItemsStore.getState().reset();
      useTasksStore.getState().reset();
      useTaskListDocStore.getState().reset();
      useBaseDocStore.getState().reset();
      resetBaseRowsIfLoaded();
      useSmartDocStore.getState().reset();
      useDriveStore.getState().reset();
      useItemStateStore.getState().reset();
      useVisitedFoldersStore.getState().reset();
    };
  }, [workspaceId]);
}
