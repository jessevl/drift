/**
 * @file recordLocks.ts
 * @description Per-record serialisation shared by the queue processor and the realtime handlers: while an operation for a record
 * is in flight, realtime events for the same record wait behind it. Once it is done they can tell their own echo
 * (a version the device already knows, see serverResult) from a genuine change by another device.
 *
 * Ignoring every event for a record for a moment after each push would lose genuine changes that arrive in that window.
 * Used by: the queue processor, the realtime manager.
 */
const chains = new Map<string, Promise<unknown>>();

/** Runs `fn` after every earlier call for the same record has finished. */
export function withRecordLock<T>(recordId: string, fn: () => Promise<T>): Promise<T> {
  const previous = chains.get(recordId) ?? Promise.resolve();
  const result = previous.then(fn, fn);
  const tail = result.catch(() => undefined);
  chains.set(recordId, tail);
  void tail.then(() => {
    if (chains.get(recordId) === tail) chains.delete(recordId);
  });
  return result;
}
