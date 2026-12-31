/**
 * @file failures.ts
 * @description Sorts what can go wrong with a request into what it means for an upload: wait for the server, wait for the user, send smaller pieces, or give the file up; and words the message a file gets.
 * Used by: the upload manager.
 */

export type Trouble =
  | 'unreachable' // no answer, or one that says "later": nothing is wrong with the file
  | 'signin'
  | 'full'
  | 'toobig' // this request, not necessarily this file
  | 'conflict'
  | 'server' // the server broke on this request
  | 'refused';

/** Statuses a proxy or a busy server gives while Drift itself is away for a moment. */
const LATER = new Set([0, 408, 423, 425, 429, 502, 503, 504]);

export function troubleOf(status: number | undefined, message = ''): Trouble {
  if (status === undefined || LATER.has(status) || (status >= 520 && status <= 529)) return 'unreachable';
  if (status === 401) return 'signin';
  if (status === 409) return 'conflict';
  if (status === 507 || (status === 413 && /not enough storage/i.test(message))) return 'full';
  if (status === 413) return 'toobig';
  return status >= 500 ? 'server' : 'refused';
}

/** The HTTP status and message of an error of the PocketBase client or of a batch, whichever it was. */
export function detailsOf(error: unknown): { status: number | undefined; message: string } {
  const status = (error as { status?: unknown } | null)?.status;
  return { status: typeof status === 'number' ? status : undefined, message: error instanceof Error ? error.message : '' };
}

/** What a file that is given up says in the tray. */
export function failureText(status: number | undefined, message: string): string {
  if (message) return message;
  if (status === 413) return 'A proxy in front of Drift refuses uploads of this size. Raise its limit for request bodies.';
  if (status === 403) return 'You may not add files here';
  if (status === 404) return 'The folder is no longer there';
  return status ? `The server refused this file (${status})` : 'The upload failed';
}

export const UNREADABLE = 'The file was changed or moved after you picked it. Add it again.';
export const LOST = 'The browser did not keep this file. Add it again to finish.';
export const KEEPS_BREAKING = 'The connection broke off each time this file was sent';
