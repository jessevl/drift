/**
 * @file blockDiff.worker.ts
 * @description Web worker that compares two page documents block by block, for pages too large to compare on the main thread.
 * Used by: runBlockDiff (blockDiffRunner.ts).
 */
import { diffBlocks, type BlockDiff } from './versionBlocks';

interface Request {
  version: Record<string, unknown>;
  current: Record<string, unknown>;
}

self.onmessage = (event: MessageEvent<Request>) => {
  const result: BlockDiff = diffBlocks(event.data.version, event.data.current);
  self.postMessage(result);
};
