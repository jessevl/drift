/**
 * @file uploadsApi.ts
 * @description The upload endpoints: `POST /api/folders/ensure`, `POST /api/uploads/batch` for small files, and the resumable tus endpoint at `/api/uploads/`.
 * Based on docs/api/uploads.md
 *
 * Components and the upload manager go through here, never to PocketBase directly. The tus client sends the signed-in
 * token with every request; chunks are 8 MB and a failed request is retried a few times before the upload reports an error.
 * Used by: the upload manager (features/drive/upload).
 */
import { Upload, type DetailedError } from 'tus-js-client';
import { pb } from './client';

/** What to do when a name is taken. `ask` stores nothing and answers 409, so the UI can ask. */
export type ConflictMode = 'suffix' | 'replace' | 'skip' | 'ask';

/** Files smaller than this go through the batch endpoint. */
export const BATCH_FILE_LIMIT = 4 * 1024 * 1024;
/** Size of a tus chunk. */
export const TUS_CHUNK_BYTES = 8 * 1024 * 1024;
/** The batch endpoint's limits. */
export const BATCH_MAX_FILES = 50;
export const BATCH_MAX_BYTES = 32 * 1024 * 1024;

/** The outcome of one uploaded file. */
export interface UploadOutcome {
  name: string;
  status: 'created' | 'replaced' | 'skipped' | 'error';
  item?: string;
  type?: string;
  warning?: string;
  error?: string;
  /** The HTTP status a failure corresponds to (409 = name taken, 413 = over the quota). */
  code?: number;
}

/** Folders the server created or found for relative paths ("a/b"), keyed by path. */
export async function ensureFolders(workspace: string, parent: string, paths: readonly string[]): Promise<Record<string, string>> {
  const response = await pb.send<{ folders: Record<string, string> }>('/api/folders/ensure', {
    method: 'POST',
    body: { workspace, parent, paths },
  });
  return response.folders;
}

/** Sends small files in one multipart request. The fields come first so the server can stream each file to disk. */
export async function postBatch(workspace: string, parent: string, conflict: ConflictMode, files: readonly File[], signal?: AbortSignal, ifVersion?: string): Promise<UploadOutcome[]> {
  const body = new FormData();
  body.append('workspace', workspace);
  body.append('parent', parent);
  body.append('conflict', conflict);
  // With `replace`: refuse (409) when the file's current version is another one than the editor opened.
  if (ifVersion) body.append('ifVersion', ifVersion);
  for (const file of files) body.append('files', file, file.name);
  const response = await pb.send<{ results: UploadOutcome[] }>('/api/uploads/batch', { method: 'POST', body, signal });
  return response.results;
}

/** A started or resumable tus upload. */
export interface TusUpload {
  /** Starts the upload, or continues it from the offset the server has. */
  start: () => void;
  /** Stops sending; `start` resumes. */
  abort: () => Promise<void>;
  /** Stops for good and deletes what the server holds. */
  terminate: () => Promise<void>;
}

export interface TusRequest {
  file: File;
  workspace: string;
  parent: string;
  name: string;
  conflict: ConflictMode;
  onProgress: (sent: number, total: number) => void;
  /** Called with the server's answer when the last chunk was accepted. */
  onDone: (outcome: UploadOutcome) => void;
  onError: (error: { message: string; status?: number }) => void;
}

const RETRY_DELAYS_MS = [0, 1000, 3000, 5000, 10_000];

/** Whether a failed request is worth repeating: network errors, timeouts, throttling and server errors, not refusals. */
function shouldRetry(error: Error): boolean {
  const status = (error as DetailedError).originalResponse?.getStatus();
  if (status === undefined) return true;
  return status >= 500 || status === 408 || status === 423 || status === 429;
}

function outcomeOf(name: string, headers: (name: string) => string | undefined): UploadOutcome | null {
  const status = headers('X-Drift-Status');
  if (!status) return null;
  const decode = (value: string | undefined) => (value ? decodeURIComponent(value) : undefined);
  return {
    name: decode(headers('X-Drift-Name')) ?? name,
    status: status as UploadOutcome['status'],
    item: headers('X-Drift-Item') || undefined,
    type: headers('X-Drift-Type') || undefined,
    warning: decode(headers('X-Drift-Warning')),
  };
}

/** Prepares a resumable upload; nothing is sent until `start`. Resumes an earlier attempt for the same file and destination. */
export function createTusUpload(request: TusRequest): TusUpload {
  const { file, workspace, parent, name, conflict } = request;
  let outcome: UploadOutcome | null = null;

  const upload = new Upload(file, {
    endpoint: `${pb.baseURL}/api/uploads/`,
    chunkSize: TUS_CHUNK_BYTES,
    retryDelays: RETRY_DELAYS_MS,
    metadata: { workspace, parent, name, conflict, filetype: file.type },
    // The same file sent to another folder (or under another name) is another upload.
    fingerprint: async () => ['drift', workspace, parent, name, file.size, file.lastModified].join('|'),
    onShouldRetry: (error) => shouldRetry(error),
    onBeforeRequest: (req) => {
      req.setHeader('Authorization', pb.authStore.token);
    },
    // Also reads the HEAD of a resume: when the last PATCH response was lost, the server answers the full offset with the same
    // X-Drift-* headers, tus-js-client then finishes without sending the file again, and the outcome comes from here.
    onAfterResponse: (_req, res) => {
      const found = outcomeOf(name, (header) => res.getHeader(header) ?? undefined);
      if (found && res.getStatus() < 300) outcome = found;
    },
    onProgress: request.onProgress,
    onSuccess: () => request.onDone(outcome ?? { name, status: 'created' }),
    onError: (error) => {
      const detailed = error as DetailedError;
      const status = detailed.originalResponse?.getStatus();
      const body = detailed.originalResponse?.getBody() ?? '';
      // The server answers "ERR_DRIFT_...: message"; show the message.
      const message = body.includes(': ') ? body.slice(body.indexOf(': ') + 2).trim() : error.message;
      request.onError({ message: message || 'The upload failed', status });
    },
  });

  return {
    start: () => {
      void upload.findPreviousUploads().then((previous) => {
        const resumable = previous[0];
        if (resumable) upload.resumeFromPreviousUpload(resumable);
        upload.start();
      });
    },
    abort: () => upload.abort(false),
    terminate: () => upload.abort(true),
  };
}
