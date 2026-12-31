/**
 * @file uploadQueue.ts
 * @description Inline assets for offline editing: a file is hashed (SHA-256) and stored on the device at once, the editor
 * references it as `asset:<sha>` immediately, and a worker uploads queued assets when the device is online.
 * Based on planneer@a73f6b2:frontend/src/lib/syncEngine/imageUpload.ts
 *
 * A content hash is known before any upload, so the document never changes: `resolveAssetUrl` maps the same reference to
 * a local blob URL while the asset is pending and to the server URL (with a short-lived token) afterwards.
 * Used by: the editor, uploads, the queue processor, the sync store.
 */
import type { UpdateSpec } from 'dexie';
import { pb } from '@/api/client';
import { RETRY, devLog } from '@/lib/config';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { offlineDb, type QueuedAsset, type QueuedFile, type QueuedUpload } from './offlineDb';
import { describeError, isNetworkError } from './engine/utils';

/** Prefix of an asset reference inside a document. */
export const ASSET_PREFIX = 'asset:';

const TOKEN_BATCH_DELAY_MS = 10;
const TOKEN_BATCH_SIZE = 200;
/** A token is renewed this long before it expires (ms). */
const TOKEN_MARGIN_MS = 60_000;
/** How long a local blob URL stays valid after its asset uploaded, so images on screen do not break (ms). */
const BLOB_URL_GRACE_MS = 60_000;

/** Reads the bytes of a file. */
async function readBytes(file: Blob): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'));
    reader.readAsArrayBuffer(file);
  });
}

/** The SHA-256 of the bytes as lowercase hex, which is how the server names a blob. */
export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function queueKey(workspace: string, sha: string): string {
  return `${workspace}:${sha}`;
}

function currentWorkspace(): string {
  const id = useWorkspaceStore.getState().currentWorkspaceId;
  if (!id) throw new Error('[uploadQueue] No workspace is selected');
  return id;
}

let uploading: Promise<void> | null = null;

/**
 * Stores a file for upload and returns its reference (`asset:<sha>`) at once; nothing waits for the network.
 * Adding the same bytes twice queues them once.
 */
export async function addAsset(file: File | Blob, workspace: string = currentWorkspace()): Promise<string> {
  const bytes = await readBytes(file);
  const sha = await sha256Hex(bytes);
  const id = queueKey(workspace, sha);

  if (!(await offlineDb.uploadQueue.get(id))) {
    await offlineDb.uploadQueue.put({
      id,
      workspace,
      sha,
      mime: file.type,
      name: file instanceof File ? file.name : sha,
      size: bytes.byteLength,
      bytes,
      createdAt: Date.now(),
      attempts: 0,
    });
  }

  if (typeof navigator === 'undefined' || navigator.onLine) {
    setTimeout(() => void processUploadQueue(workspace).catch((e: unknown) => devLog('[uploadQueue] Upload failed:', e)), 0);
  }
  return `${ASSET_PREFIX}${sha}`;
}

/** How many assets wait for upload (in one workspace, or in all). */
export async function getPendingUploadCount(workspace?: string): Promise<number> {
  if (workspace) return offlineDb.uploadQueue.where('workspace').equals(workspace).count();
  return offlineDb.uploadQueue.count();
}

async function uploadOne(asset: QueuedAsset): Promise<void> {
  const body = new FormData();
  // The server streams the file to storage, so the workspace field has to come first.
  body.append('workspace', asset.workspace);
  body.append('file', new Blob([asset.bytes], { type: asset.mime }), asset.name);
  await pb.send('/api/blobs', { method: 'POST', body });
}

async function markUploadFailed(asset: QueuedAsset, error: unknown): Promise<void> {
  const backoff = Math.min(RETRY.INITIAL_DELAY_MS * Math.pow(RETRY.BACKOFF_FACTOR, asset.attempts), RETRY.SYNC_QUEUE_MAX_BACKOFF_MS);
  await offlineDb.uploadQueue.update(asset.id, {
    attempts: asset.attempts + 1,
    lastError: describeError(error),
    retryAfter: Date.now() + backoff,
  });
}

async function runUploads(workspace: string): Promise<void> {
  const now = Date.now();
  const due = await offlineDb.uploadQueue
    .where('workspace')
    .equals(workspace)
    .filter((a) => a.kind !== 'file' && (!a.retryAfter || a.retryAfter <= now))
    .sortBy('createdAt');

  for (const asset of due as QueuedAsset[]) {
    try {
      await uploadOne(asset);
      await offlineDb.uploadQueue.delete(asset.id);
      releaseBlobUrl(asset.sha);
    } catch (error) {
      await markUploadFailed(asset, error);
      // A connection problem will hit the rest as well; wait for the next run.
      if (isNetworkError(error)) return;
    }
  }
}

/**
 * Uploads the queued assets of a workspace that are due. Runs one at a time; a call while another is running waits for
 * it and then checks again.
 */
export async function processUploadQueue(workspace: string): Promise<void> {
  while (uploading) await uploading;
  const run = runUploads(workspace).finally(() => {
    if (uploading === run) uploading = null;
  });
  uploading = run;
  await run;
}

// ============================================================================
// Resolving references
// ============================================================================

const blobUrls = new Map<string, string>();

function releaseBlobUrl(sha: string): void {
  const url = blobUrls.get(sha);
  if (!url) return;
  blobUrls.delete(sha);
  setTimeout(() => URL.revokeObjectURL(url), BLOB_URL_GRACE_MS);
}

interface CachedToken {
  token: string;
  expires: number;
}

const tokens = new Map<string, CachedToken>();
const waiting = new Map<string, Array<(token: string | null) => void>>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

async function flushTokenRequests(): Promise<void> {
  flushTimer = null;
  const hashes = [...waiting.keys()].slice(0, TOKEN_BATCH_SIZE);
  const resolvers = new Map(hashes.map((sha) => [sha, waiting.get(sha) ?? []]));
  for (const sha of hashes) waiting.delete(sha);
  if (waiting.size > 0) flushTimer = setTimeout(() => void flushTokenRequests(), TOKEN_BATCH_DELAY_MS);

  let granted: Record<string, string> = {};
  let expires = 0;
  try {
    const response = await pb.send<{ tokens: Record<string, string>; expires: string }>('/api/blobs/tokens', {
      method: 'POST',
      body: { hashes },
    });
    granted = response.tokens;
    expires = new Date(response.expires).getTime();
  } catch (error) {
    devLog('[uploadQueue] Could not fetch asset tokens:', error);
  }

  for (const [sha, callbacks] of resolvers) {
    const token = granted[sha] ?? null;
    if (token) tokens.set(sha, { token, expires });
    for (const callback of callbacks) callback(token);
  }
}

/** A download token for a hash; requests made close together share one call. Null when the server gave none. */
function getToken(sha: string): Promise<string | null> {
  const cached = tokens.get(sha);
  if (cached && cached.expires - TOKEN_MARGIN_MS > Date.now()) return Promise.resolve(cached.token);

  return new Promise((resolve) => {
    const callbacks = waiting.get(sha) ?? [];
    callbacks.push(resolve);
    waiting.set(sha, callbacks);
    flushTimer ??= setTimeout(() => void flushTokenRequests(), TOKEN_BATCH_DELAY_MS);
  });
}

/** Forgets cached tokens and local blob URLs (sign-out). */
export function clearAssetCaches(): void {
  tokens.clear();
  for (const url of blobUrls.values()) URL.revokeObjectURL(url);
  blobUrls.clear();
}

/** The image sizes the server makes besides the original: 480 px (`m`) and 1200 px (`l`) wide. */
export type AssetVariant = 'm' | 'l';

/**
 * The URL to show an asset from. While the asset waits in the queue it is a blob URL made from the queued bytes; once
 * uploaded it is the server URL with a download token. A `variant` asks the server for a smaller image (it sends the
 * original when it has not made one); the queued original has no variants. Null when the asset is neither queued nor
 * readable (for example, offline and not yet cached).
 */
export async function resolveAssetUrl(sha: string, variant?: AssetVariant): Promise<string | null> {
  const existing = blobUrls.get(sha);
  if (existing) return existing;

  const queued = await offlineDb.uploadQueue.where('sha').equals(sha).first();
  if (queued && queued.kind !== 'file') {
    const url = URL.createObjectURL(new Blob([queued.bytes], { type: queued.mime }));
    blobUrls.set(sha, url);
    return url;
  }

  const token = await getToken(sha);
  if (!token) return null;
  const size = variant ? `v=${variant}&` : '';
  return `${pb.baseURL}/api/blobs/${sha}?${size}t=${encodeURIComponent(token)}`;
}

// ============================================================================
// Drive files
// ============================================================================

/** A drive file to keep; `createdAt` keeps the order of a pick. */
export type DriveFileEntry = Omit<QueuedFile, 'kind' | 'sha' | 'createdAt' | 'attempts'> & { createdAt?: number };

const rowOf = (entry: DriveFileEntry): QueuedFile => ({ createdAt: Date.now(), ...entry, kind: 'file', sha: '', attempts: 0 });

/** Keeps a drive file on the device until it is uploaded, so it survives going offline and reloads. */
export async function queueDriveFile(entry: DriveFileEntry): Promise<void> {
  await offlineDb.uploadQueue.put(rowOf(entry));
}

/** Notes many drive files at once, usually without their bytes. */
export async function noteDriveFiles(entries: readonly DriveFileEntry[]): Promise<void> {
  await offlineDb.uploadQueue.bulkPut(entries.map(rowOf));
}

/** Changes what is noted about drive files that still wait. */
export async function amendDriveFiles(ids: readonly string[], changes: Partial<Pick<QueuedFile, 'conflict' | 'owner'>>): Promise<void> {
  await offlineDb.uploadQueue.bulkUpdate(ids.map((key) => ({ key, changes: changes as UpdateSpec<QueuedUpload> })));
}

/**
 * Takes over the drive files no open tab works on, oldest first. Files of the tabs in `alive` stay theirs and are only
 * counted. One transaction, so two tabs that start together never take the same file.
 */
export async function claimDriveFiles(owner: string, alive: ReadonlySet<string>): Promise<{ rows: QueuedFile[]; others: number }> {
  return offlineDb.transaction('rw', offlineDb.uploadQueue, async () => {
    const rows: QueuedFile[] = [];
    const claimed: string[] = [];
    let others = 0;
    for (const row of await listQueuedDriveFiles()) {
      if (row.owner && row.owner !== owner && alive.has(row.owner)) {
        others++;
        continue;
      }
      if (row.owner !== owner) claimed.push(row.id);
      rows.push({ ...row, owner });
    }
    await amendDriveFiles(claimed, { owner });
    return { rows, others };
  });
}

/** The drive files waiting on this device, oldest first. */
export async function listQueuedDriveFiles(): Promise<QueuedFile[]> {
  const rows = await offlineDb.uploadQueue.filter((row) => row.kind === 'file').sortBy('createdAt');
  return rows as QueuedFile[];
}

/** Forgets drive files that finished or were cancelled. */
export async function removeQueuedDriveFiles(ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await offlineDb.uploadQueue.bulkDelete([...ids]);
}
