/**
 * @file freedSpace.ts
 * @description After something was deleted for good: asks the server for the storage report a few times, further and further apart, until the space has come free, so the storage figures on screen follow without a reload. The server frees it in the background, usually within seconds; bytes uploaded in the last minutes take a little longer.
 * Used by: the trash view, the storage settings.
 */
import { fetchStorage, type StorageReport } from '@/api/storageApi';
import { useWorkspaceStore } from '@/stores/workspaceStore';

/** Seconds between two looks: about ten minutes in all. What is still being cleared then waits for the nightly cleanup. */
const WAITS = [2, 3, 5, 10, 20, 40, 80, 160, 280];

let stopLast = () => {};

/** Follows the workspace's space until nothing is being cleared, and gives every report to `onReport`. A new call replaces the one that runs. */
export function followFreedSpace(workspaceId: string, onReport?: (report: StorageReport) => void): void {
  stopLast();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const look = (turn: number) => {
    const wait = WAITS[turn];
    if (wait === undefined) return;
    timer = setTimeout(() => {
      fetchStorage(workspaceId)
        .then((report) => {
          if (stopped) return true;
          useWorkspaceStore.getState().setStorageUsed(workspaceId, report.used);
          onReport?.(report);
          return report.clearing.bytes === 0;
        })
        .catch(() => false) // offline for a moment: the next look may succeed
        .then((done) => {
          if (!done && !stopped) look(turn + 1);
        });
    }, wait * 1000);
  };
  look(0);
  stopLast = () => {
    stopped = true;
    clearTimeout(timer);
  };
}
