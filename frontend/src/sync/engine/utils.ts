/**
 * @file utils.ts
 * @description Helpers of the sync engine: error classification, document parsing, server time parsing and the removal of
 * sync metadata before records leave the engine.
 * Ported from planneer@a73f6b2:frontend/src/lib/syncEngine/utils.ts (the block diff and table helpers moved to ../blockDiff.ts)
 *
 * Used by: the engine modules.
 */
import type { Item } from '@/items/types';
import type { TaskRecord } from '@/api/taskRecordsApi';
import type { OfflineItem, OfflineTask } from '../offlineDb';

export function statusOf(err: unknown): number | null {
  if (!err || typeof err !== 'object' || !('status' in err)) return null;
  const status = (err as { status: unknown }).status;
  return typeof status === 'number' ? status : null;
}

/** A readable message for an error of any shape (a PocketBase response error, an Error, a plain object, a string). */
export function describeError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'object' && err !== null && 'message' in err && typeof err.message === 'string') return err.message;
  return String(err);
}

/**
 * A PocketBase "not unique" validation error: the record already exists. The SDK's `data` (an alias of `response`) is the
 * whole response body, so the field errors sit one level down (`data.data.id`); the flat shape is accepted as well.
 */
export function isNotUniqueError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { data?: { id?: { code?: string }; data?: { id?: { code?: string } } } };
  return e.data?.data?.id?.code === 'validation_not_unique' || e.data?.id?.code === 'validation_not_unique';
}

export function is404Error(err: unknown): boolean {
  return statusOf(err) === 404;
}

/** A name clash or a folder that is not empty. */
export function isConflictError(err: unknown): boolean {
  return statusOf(err) === 409;
}

/**
 * A network failure (status 0, "Failed to fetch") or a rate limit (429): the operation is fine, the connection is
 * not, so the queue pauses and tries again later.
 */
export function isNetworkError(err: unknown): boolean {
  if (!err) return false;
  const status = statusOf(err);
  if (status === 0 || status === 429) return true;

  const message = String(err).toLowerCase();
  return (
    message.includes('failed to fetch') ||
    message.includes('network error') ||
    message.includes('status 0') ||
    message.includes('clientresponseerror 0') ||
    message.includes('status 429') ||
    message.includes('too many requests')
  );
}

/**
 * A rejection that retrying cannot fix: a 4xx other than a missing record or a rate limit. The queue drops the
 * operation and resyncs the record from the server instead of backing off forever.
 */
export function isPermanentError(err: unknown): boolean {
  const status = statusOf(err);
  return status !== null && status >= 400 && status < 500 && status !== 404 && status !== 429;
}

/** The block ids of a page document string. */
export function extractBlockIds(content: string | null): string[] {
  if (!content) return [];
  try {
    return Object.keys(JSON.parse(content));
  } catch {
    return [];
  }
}

/** Parses a document string; {} for null, undefined or invalid input. */
export function parseContent(content: string | null | undefined): Record<string, unknown> {
  if (!content) return {};
  try {
    const parsed: unknown = typeof content === 'string' ? JSON.parse(content) : content;
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The block map of a page document. */
export function parseBlocks(content: string | null | undefined): Record<string, unknown> {
  return parseContent(content);
}

/** The document for a block map (the identity, kept so the call sites read as what they mean). */
export function reconstructContent(blocks: Record<string, unknown>): Record<string, unknown> {
  return blocks;
}

/**
 * Time of a server timestamp in ms. PocketBase writes `2026-10-09 10:00:00.000Z` with a space, which not every
 * browser parses; an unparsable value gives 0.
 */
export function parseServerTime(value: string | undefined | null): number {
  if (!value) return 0;
  const time = new Date(value.includes('T') ? value : value.replace(' ', 'T')).getTime();
  return Number.isNaN(time) ? 0 : time;
}

/** A copy of the object without the named keys. */
export function omitKeys<T extends object, K extends keyof T>(obj: T, keys: readonly K[]): Omit<T, K> {
  const copy = { ...obj };
  for (const key of keys) delete copy[key];
  return copy;
}

const SYNC_KEYS = ['_syncStatus', '_hlc', '_fieldHLCs'] as const;

/** An item without its sync metadata. */
export function stripItemMetadata(item: OfflineItem): Item {
  return omitKeys(item, SYNC_KEYS);
}

/** A task without its sync metadata. */
export function stripTaskMetadata(task: OfflineTask): TaskRecord {
  return omitKeys(task, SYNC_KEYS);
}

let exclusive: Promise<unknown> = Promise.resolve();

/**
 * Runs `fn` after every earlier call has finished. Local writes and the merge of a server answer both read a record
 * and write it back; run one after the other they cannot overwrite each other's change.
 */
export function runExclusive<T>(fn: () => Promise<T>): Promise<T> {
  const result = exclusive.then(fn, fn);
  exclusive = result.catch(() => undefined);
  return result;
}
