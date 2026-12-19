/**
 * @file hlcState.ts
 * @description Persists the hybrid logical clock, so timestamps keep increasing across sessions.
 * Ported from planneer@a73f6b2:frontend/src/lib/syncEngine/hlcState.ts
 *
 * Used by: the engine and the local operations.
 */
import { getHLC } from '../crdt';
import { loadHLCState, saveHLCState } from '../offlineDb';

/** Restores the clock from IndexedDB. */
export async function restoreHLCState(): Promise<void> {
  const state = await loadHLCState();
  if (state) getHLC().restore({ ts: state.ts, counter: state.counter });
}

/** Writes the current clock to IndexedDB. */
export async function persistHLCState(): Promise<void> {
  await saveHLCState(getHLC().export());
}
