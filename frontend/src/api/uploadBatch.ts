/**
 * @file uploadBatch.ts
 * @description Sends one batch of small files to `POST /api/uploads/batch` with progress, a watch on stalled connections, and an id per file that makes sending it twice harmless; also `POST /api/uploads/known` and the check whether the server answers at all.
 * Based on docs/api/uploads.md
 *
 * It uses XMLHttpRequest because `fetch` cannot tell how much of a request body has gone out, and a batch of 32 MB on
 * a slow line would otherwise look stuck, or be stuck without anyone noticing.
 * Used by: the upload manager (features/drive/upload).
 */
import { pb } from './client';
import { modifiedOf, type ConflictMode, type UploadOutcome } from './uploadsApi';

/** No bytes for this long while a request is being sent means the connection is dead (ms). */
const STALL_MS = 60_000;
/** Storing a full batch on a slow disk may take a while after its last byte (ms). */
const ANSWER_MS = 5 * 60_000;
const HEALTH_TIMEOUT_MS = 10_000;

/** A request that did not succeed. `status` is undefined when no answer came. */
export class UploadError extends Error {
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'UploadError';
    this.status = status;
  }
}

export interface BatchOptions {
  signal?: AbortSignal;
  /** The id each file gets on the server, in the order of the files. */
  ids?: readonly string[];
  /** Bytes of the files sent so far. */
  onProgress?: (sent: number) => void;
}

/** The message of a PocketBase error body; undefined for anything else, such as the HTML page of a proxy. */
function serverMessage(body: string): string | undefined {
  try {
    const message = (JSON.parse(body) as { message?: unknown }).message;
    return typeof message === 'string' && message !== '' ? message : undefined;
  } catch {
    return undefined;
  }
}

/** Sends small files in one multipart request. The fields come first, so the server can stream each file to disk. */
export function uploadBatch(workspace: string, parent: string, conflict: ConflictMode, files: readonly File[], options: BatchOptions = {}): Promise<UploadOutcome[]> {
  const body = new FormData();
  body.append('workspace', workspace);
  body.append('parent', parent);
  body.append('conflict', conflict);
  files.forEach((file, i) => {
    // These two belong to the file that follows them.
    body.append('modified', modifiedOf(file));
    const id = options.ids?.[i];
    if (id) body.append('id', id);
    body.append('files', file, file.name);
  });
  const total = files.reduce((sum, file) => sum + file.size, 0);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let watch: ReturnType<typeof setTimeout> | undefined;
    const patience = (ms: number) => {
      clearTimeout(watch);
      watch = setTimeout(() => {
        fail(new UploadError('The connection stalled'));
        xhr.abort();
      }, ms);
    };
    const stop = () => {
      clearTimeout(watch);
      options.signal?.removeEventListener('abort', onAbort);
    };
    const fail = (error: UploadError) => {
      stop();
      reject(error);
    };
    const onAbort = () => {
      fail(new UploadError('The upload was stopped'));
      xhr.abort();
    };
    xhr.upload.onprogress = (event) => {
      patience(event.loaded < event.total ? STALL_MS : ANSWER_MS);
      options.onProgress?.(Math.min(total, event.loaded)); // the fields around the files are a few hundred bytes
    };
    xhr.upload.onload = () => patience(ANSWER_MS);
    xhr.onerror = () => fail(new UploadError('The connection was lost'));
    xhr.onload = () => {
      if (xhr.status !== 200) return fail(new UploadError(serverMessage(xhr.responseText) ?? '', xhr.status));
      try {
        const { results } = JSON.parse(xhr.responseText) as { results?: UploadOutcome[] };
        if (!Array.isArray(results)) throw new Error('no results');
        stop();
        resolve(results);
      } catch {
        // A 200 that is not ours comes from something in between, such as a sign-in page of the network.
        fail(new UploadError('The answer did not come from Drift'));
      }
    };
    if (options.signal?.aborted) return onAbort();
    options.signal?.addEventListener('abort', onAbort);
    xhr.open('POST', `${pb.baseURL}/api/uploads/batch`);
    if (pb.authStore.token) xhr.setRequestHeader('Authorization', pb.authStore.token);
    patience(STALL_MS);
    xhr.send(body);
  });
}

/** What the server knows about a file that is about to be sent. */
export interface KnownQuery {
  name: string;
  size: number;
  modified?: number;
  sha256?: string;
}

export interface KnownFile {
  /** `new`: the name is free. `taken`: something else has it. `maybe`: same name and size, the hash will tell. `same`: this very file. */
  state: 'new' | 'taken' | 'maybe' | 'same';
  item?: string;
  name?: string;
}

/** Files per question. */
export const KNOWN_MAX_FILES = 500;

/** Asks which of the files a folder has already; the answers come in the order of the files. */
export async function knownFiles(workspace: string, parent: string, files: readonly KnownQuery[]): Promise<KnownFile[]> {
  const response = await pb.send<{ files: KnownFile[] }>('/api/uploads/known', { method: 'POST', body: { workspace, parent, files }, requestKey: null });
  return response.files;
}

/** Whether Drift answers. A page some network puts in between does not count. */
export async function serverAnswers(): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    const response = await fetch(`${pb.baseURL}/api/health`, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) return false;
    return ((await response.json()) as { status?: unknown }).status === 'ok';
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
