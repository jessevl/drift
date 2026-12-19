/**
 * @file blockDiffRunner.ts
 * @description Runs the block comparison on the main thread for ordinary pages and in a worker above the size threshold.
 * Used by: SnapshotView, PageCompare.
 */
import { diffBlocks, needsWorker, type BlockDiff } from './versionBlocks';

export function runBlockDiff(version: Record<string, unknown>, current: Record<string, unknown>): Promise<BlockDiff> {
  if (!needsWorker(version, current) || typeof Worker === 'undefined') return Promise.resolve(diffBlocks(version, current));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./blockDiff.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<BlockDiff>) => {
      resolve(event.data);
      worker.terminate();
    };
    worker.onerror = (error) => {
      reject(new Error(error.message));
      worker.terminate();
    };
    worker.postMessage({ version, current });
  });
}
