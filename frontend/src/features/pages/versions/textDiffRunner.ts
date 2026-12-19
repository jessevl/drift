/**
 * @file textDiffRunner.ts
 * @description The exact text diff of two versions of a page for the compare view. Small texts are diffed on the main thread; past `WORKER_ABOVE` characters the diff runs in a worker with no time limit, so a large page is compared completely and the tab stays responsive (the merge view's own diff gives up after half a second and shows a coarse one).
 *
 * `mergeDiffConfig` hands the result to the merge view: its `override` returns the precomputed changes for the whole texts and diffs the small inner ranges itself.
 * Used by: PageCompare.
 */
import { Change, diff } from '@codemirror/merge';

/** Combined size above which the diff leaves the main thread. */
export const WORKER_ABOVE = 20_000;
/** The merge view's limit for the small diffs it makes itself (inside one changed range). */
const INNER_TIMEOUT_MS = 500;

type Tuples = Array<[number, number, number, number]>;

function inline(a: string, b: string): Tuples {
  return diff(a, b).map((c): [number, number, number, number] => [c.fromA, c.toA, c.fromB, c.toB]);
}

/** The changes between two texts, in a worker when they are big. Resolves to plain tuples [fromA, toA, fromB, toB]. */
export function runTextDiff(a: string, b: string): Promise<Tuples> {
  if (a.length + b.length <= WORKER_ABOVE || typeof Worker === 'undefined') return Promise.resolve(inline(a, b));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./textDiff.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<Tuples>) => {
      resolve(event.data);
      worker.terminate();
    };
    worker.onerror = (error) => {
      reject(new Error(error.message));
      worker.terminate();
    };
    worker.postMessage({ a, b });
  });
}

/** A `diffConfig` for the merge view that uses the precomputed changes for exactly these two texts. */
export function mergeDiffConfig(a: string, b: string, tuples: Tuples): { timeout: number; override: (x: string, y: string) => readonly Change[] } {
  return {
    timeout: INNER_TIMEOUT_MS,
    override: (x, y) => (x === a && y === b ? tuples.map(([fromA, toA, fromB, toB]) => new Change(fromA, toA, fromB, toB)) : diff(x, y, { timeout: INNER_TIMEOUT_MS })),
  };
}
