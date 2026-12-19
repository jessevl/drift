/**
 * @file importProtocol.ts
 * @description The messages between the import client and the import worker: a call by method name with its arguments, progress while it runs, and its result or error.
 * Used by: parse.worker.ts and importClient.ts.
 */
import type { ImportSession, Progress } from './session';

/** The session methods the worker answers, without the progress callback (it travels as messages). */
export type Method = 'open' | 'read' | 'plan' | 'rows' | 'duplicates' | 'columnText' | 'links';

export type Args<M extends Method> = M extends 'read' ? [Parameters<ImportSession['read']>[0]] : Parameters<ImportSession[M]>;
export type Result<M extends Method> = ReturnType<ImportSession[M]>;

export interface CallMessage {
  id: number;
  method: Method;
  args: unknown[];
}

export type ReplyMessage =
  | { id: number; progress: { stage: string; done: number; total: number } }
  | { id: number; result: unknown }
  | { id: number; error: string };

/** Runs one call on a session; `read` reports progress through `progress`. */
export function dispatch(session: ImportSession, call: CallMessage, progress: Progress): unknown {
  const a = call.args;
  switch (call.method) {
    case 'open':
      return session.open(...(a as Parameters<ImportSession['open']>));
    case 'read':
      return session.read(a[0] as Parameters<ImportSession['read']>[0], progress);
    case 'plan':
      return session.plan(...(a as Parameters<ImportSession['plan']>));
    case 'rows':
      return session.rows(...(a as Parameters<ImportSession['rows']>));
    case 'duplicates':
      return session.duplicates(...(a as Parameters<ImportSession['duplicates']>));
    case 'columnText':
      return session.columnText(...(a as Parameters<ImportSession['columnText']>));
    case 'links':
      return session.links(...(a as Parameters<ImportSession['links']>));
  }
}
