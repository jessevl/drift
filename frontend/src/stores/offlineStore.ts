/**
 * @file offlineStore.ts
 * @description "Available offline" for this device: which items are marked, how far the downloads are, and what the device holds. Marking saves to the server and then reconciles the offline bucket; the marks are read from the device's own index first, so badges and the manager work with no network.
 *
 * Reconciling runs at start, on reconnect, when the tab becomes visible, every five minutes and after a change: a marked
 * folder covers files that arrive later, and this is how a device finds them.
 * Used by: the item menu, the badges, Settings → Storage, the app shell.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { toastError } from '@frameer/components';
import { saveOffline } from '@/api/offlineApi';
import { clearDeviceFiles, deviceDeps } from '@/offline/deviceDeps';
import { offlineIndex, usageOf, type OfflineMark } from '@/offline/offlineIndex';
import { reconcile, type Progress } from '@/offline/reconcile';
import type { Item } from '@/items/types';

interface OfflineState {
  /** Marked items of the open workspace by id. */
  marks: Record<string, OfflineMark>;
  running: boolean;
  progress: Progress | null;
  usage: { files: number; bytes: number };

  /** Loads the marks and usage kept on this device. */
  hydrate: (workspace: string) => Promise<void>;
  /** Reconciles now (nothing happens offline, or while another run is going: it then runs once more). */
  sync: (workspace: string) => Promise<void>;
  setOffline: (workspace: string, items: readonly Item[], on: boolean) => Promise<void>;
  /** Unmarks the open workspace's items and deletes every download and cached preview of this device. */
  removeDownloads: () => Promise<void>;
  reset: () => void;
}

const empty = { marks: {}, running: false, progress: null, usage: { files: 0, bytes: 0 } };
let again = false;

async function readUsage(workspace: string): Promise<{ files: number; bytes: number }> {
  return usageOf(await offlineIndex.files.where('workspace').equals(workspace).toArray());
}

export const useOfflineStore = create<OfflineState>()(
  devtools(
    (set, get) => ({
      ...empty,
      hydrate: async (workspace) => {
        const [marks, usage] = await Promise.all([offlineIndex.marks.where('workspace').equals(workspace).toArray(), readUsage(workspace)]);
        set({ marks: Object.fromEntries(marks.map((mark) => [mark.id, mark])), usage }, false, 'hydrate');
      },
      sync: async (workspace) => {
        if (!navigator.onLine) return;
        if (get().running) {
          again = true;
          return;
        }
        set({ running: true }, false, 'sync/start');
        try {
          do {
            again = false;
            await reconcile(workspace, deviceDeps, (progress) => set({ progress }, false, 'sync/progress'));
          } while (again);
        } catch {
          // Offline or signed out part-way: the next trigger tries again.
        } finally {
          set({ running: false, progress: null }, false, 'sync/end');
          await get().hydrate(workspace);
        }
      },
      setOffline: async (workspace, items, on) => {
        const before = get().marks;
        const next = { ...before };
        for (const item of items) {
          if (on) next[item.id] = { id: item.id, workspace, type: item.type, name: item.name };
          else delete next[item.id];
        }
        set({ marks: next }, false, 'setOffline');
        try {
          await Promise.all(items.map((item) => saveOffline(item.id, on)));
        } catch {
          set({ marks: before }, false, 'setOffline/undo');
          toastError(navigator.onLine ? 'Could not change Available offline' : 'Go online to change Available offline');
          return;
        }
        await get().sync(workspace);
      },
      removeDownloads: async () => {
        const marked = Object.keys(get().marks);
        await Promise.allSettled(marked.map((id) => saveOffline(id, false)));
        await clearDeviceFiles();
        set({ ...empty }, false, 'removeDownloads');
      },
      reset: () => {
        again = false;
        set({ ...empty }, false, 'reset');
      },
    }),
    { name: 'OfflineStore' },
  ),
);
