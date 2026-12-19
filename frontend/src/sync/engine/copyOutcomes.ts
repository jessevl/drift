/**
 * @file copyOutcomes.ts
 * @description What became of a queued copy, so the copy can be undone. A copy is queued under temporary ids and
 * the server makes the real copies with ids of its own when the operation replays; Undo needs those ids, or needs to stop
 * the copy before it is sent.
 * Used by: the engine (undoCopy), syncOperations (settles a copy), queueProcessor (skips a cancelled copy, marks one in flight).
 *
 * The state is in memory on purpose: Undo lives as long as its toast, which a reload ends anyway.
 */

/** A queued copy as its caller knows it: the operation and the temporary copies it shows until the server has made the real ones. */
export interface CopyHandle {
  opId: string;
  tempIds: string[];
}

interface Outcome {
  /** The ids of the server's root copies ([] when the server refused the copy). */
  roots: Promise<string[]>;
  resolve: (roots: string[] | Promise<string[]>) => void;
  settled: boolean;
}

const outcomes = new Map<string, Outcome>();
const inFlight = new Set<string>();
const cancelled = new Set<string>();

function outcomeOf(opId: string): Outcome {
  let outcome = outcomes.get(opId);
  if (!outcome) {
    let resolve: Outcome['resolve'] = () => undefined;
    const roots = new Promise<string[]>((done) => (resolve = done));
    outcome = { roots, resolve, settled: false };
    outcomes.set(opId, outcome);
  }
  return outcome;
}

/** Records the server's root copies of a copy operation (or [] when it was refused). A job's roots arrive later, as a promise. */
export function settleCopy(opId: string, roots: string[] | Promise<string[]>): void {
  const outcome = outcomeOf(opId);
  outcome.settled = true;
  outcome.resolve(roots);
}

/** The root copies of a copy operation, once the server has made them. */
export function copyRoots(opId: string): Promise<string[]> {
  return outcomeOf(opId).roots;
}

/**
 * Cancels a copy that has not been sent: true when it was still waiting in the queue (the caller then drops it and its
 * temporary copies), false when it is being sent or was sent (the caller waits for its roots). Synchronous, so the queue
 * cannot start sending it between the check and the cancel.
 */
export function cancelUnsentCopy(opId: string): boolean {
  if (inFlight.has(opId) || outcomes.get(opId)?.settled) return false;
  cancelled.add(opId);
  settleCopy(opId, []);
  return true;
}

/**
 * Claims an operation for sending: false when Undo cancelled it (the queue skips it), else it is marked in flight until
 * `sent`. Synchronous for the same reason as `cancelUnsentCopy`.
 */
export function claimForSending(opId: string): boolean {
  if (cancelled.delete(opId)) return false;
  inFlight.add(opId);
  return true;
}

/** Ends the in-flight mark of an operation (sent, refused or failed). */
export function sent(opId: string): void {
  inFlight.delete(opId);
}
