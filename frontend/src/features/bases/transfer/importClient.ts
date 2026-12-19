/**
 * @file importClient.ts
 * @description The main thread's handle on an import: every call goes to the import worker (loaded with the wizard, its own chunk with SheetJS) and resolves with its answer; progress messages reach the caller. Without Worker support (tests) the same session runs in this thread.
 * Used by: the import wizard, the import runner and the linked import.
 */
import type { Args, CallMessage, Method, ReplyMessage, Result } from './importProtocol';

export type OnProgress = (stage: string, done: number, total: number) => void;

export interface ImportClient {
  call<M extends Method>(method: M, args: Args<M>, onProgress?: OnProgress): Promise<Result<M>>;
  /** Hands the file to the worker; the buffer is moved, not copied. */
  transfer(bytes: ArrayBuffer): void;
  close(): void;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onProgress?: OnProgress;
}

/** Starts an import worker, or an in-thread session where workers do not exist. */
export function createImportClient(): ImportClient {
  if (typeof Worker === 'undefined') return inlineClient();
  const worker = new Worker(new URL('./parse.worker.ts', import.meta.url), { type: 'module' });
  const pending = new Map<number, Pending>();
  let next = 1;
  let transferable: ArrayBuffer | null = null;
  worker.onmessage = (event: MessageEvent<ReplyMessage>) => {
    const message = event.data;
    const waiting = pending.get(message.id);
    if (!waiting) return;
    if ('progress' in message) return waiting.onProgress?.(message.progress.stage, message.progress.done, message.progress.total);
    pending.delete(message.id);
    if ('error' in message) waiting.reject(new Error(message.error));
    else waiting.resolve(message.result);
  };
  worker.onerror = (event) => {
    for (const waiting of pending.values()) waiting.reject(new Error(event.message || 'The import worker stopped'));
    pending.clear();
  };
  return {
    call<M extends Method>(method: M, args: Args<M>, onProgress?: OnProgress) {
      const id = next++;
      return new Promise<Result<M>>((resolve, reject) => {
        pending.set(id, { resolve: (v) => resolve(v as Result<M>), reject, onProgress });
        const message: CallMessage = { id, method, args: [...args] };
        const moved = transferable;
        transferable = null;
        worker.postMessage(message, moved ? [moved] : []);
      });
    },
    transfer(bytes) {
      transferable = bytes;
    },
    close() {
      worker.terminate();
      for (const waiting of pending.values()) waiting.reject(new Error('The import was closed'));
      pending.clear();
    },
  };
}

function inlineClient(): ImportClient {
  const loading = Promise.all([import('./session'), import('./importProtocol')]).then(([s, p]) => ({ session: new s.ImportSession(), dispatch: p.dispatch }));
  return {
    async call<M extends Method>(method: M, args: Args<M>, onProgress?: OnProgress) {
      const { session, dispatch } = await loading;
      return dispatch(session, { id: 0, method, args: [...args] }, onProgress ?? (() => undefined)) as Result<M>;
    },
    transfer: () => undefined,
    close: () => undefined,
  };
}
