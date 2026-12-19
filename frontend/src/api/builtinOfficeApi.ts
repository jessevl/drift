/**
 * @file builtinOfficeApi.ts
 * @description The built-in (in-browser) office editor's endpoints: take the editor lock when a file opens for editing, the 30-second heartbeat that keeps it, the release on close, and the save under the lock (one version per editing session).
 * Based on docs/api/office.md ("Built-in editor")
 *
 * Used by: the built-in editor (useBuiltinLock, BuiltinOfficeEditor).
 */
import { ClientResponseError } from 'pocketbase';
import { pb } from './client';
import type { OfficeEditor } from './officeApi';

/** Someone else holds the file (another person, or the same person in another window), or a desktop app locked it. */
export interface LockHeld {
  mode: 'view';
  /** The holder's name; absent when a desktop app holds a WebDAV lock (then `notice` says so). */
  holder?: string;
  /** The caller holds it, in another window. */
  self?: boolean;
  /** "Being edited in the document editor by NAME". */
  message?: string;
  /** Why it is read-only when no person holds it (a desktop app's WebDAV lock). */
  notice?: string;
}

export type LockAnswer = { mode: 'edit'; lock: string; version: string } | LockHeld;

const itemPath = (id: string) => `/api/items/${encodeURIComponent(id)}`;

/** Asks to edit the file: the lock, or read-only with who has it. */
export function takeOfficeLock(id: string): Promise<LockAnswer> {
  return pb.send<LockAnswer>(`${itemPath(id)}/office-lock`, { method: 'POST', body: {} });
}

/** The heartbeat: keeps the lock and the "Editing" presence. Answers the editors, or who took the file when the lock was lost. */
export async function refreshOfficeLock(id: string, lock: string): Promise<{ editors: OfficeEditor[] } | LockHeld> {
  try {
    return await pb.send<{ editors: OfficeEditor[] }>(`${itemPath(id)}/office-lock/refresh`, { method: 'POST', body: { lock } });
  } catch (error) {
    if (error instanceof ClientResponseError && error.status === 409) return error.response as LockHeld;
    throw error;
  }
}

/** Frees the file and ends the editing session. Sent while the page may be leaving, so it must survive the unload. */
export async function releaseOfficeLock(id: string, lock: string): Promise<void> {
  await pb.send(`${itemPath(id)}/office-lock/release`, { method: 'POST', body: { lock }, keepalive: true });
}

export type BuiltinSaveOutcome = { status: 'saved'; version: string } | { status: 'conflict' } | { status: 'locked'; held: LockHeld } | { status: 'error'; message: string };

/**
 * Saves the document's bytes under the lock. `ifVersion` is the version the editor last knew (empty to overwrite
 * whatever is there); a file changed since answers "conflict", a lock someone else holds now answers "locked".
 */
export async function saveUnderOfficeLock(id: string, lock: string, ifVersion: string, bytes: Uint8Array): Promise<BuiltinSaveOutcome> {
  const query = new URLSearchParams({ lock });
  if (ifVersion) query.set('ifVersion', ifVersion);
  try {
    const response = await fetch(pb.buildURL(`${itemPath(id)}/office-save?${query.toString()}`), {
      method: 'POST',
      headers: { Authorization: pb.authStore.token, 'Content-Type': 'application/octet-stream' },
      body: bytes as BlobPart,
    });
    const body: unknown = await response.json().catch(() => ({}));
    const fields = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
    if (response.ok && typeof fields.version === 'string') return { status: 'saved', version: fields.version };
    if (response.status === 409) return 'holder' in fields || 'notice' in fields ? { status: 'locked', held: fields as unknown as LockHeld } : { status: 'conflict' };
    return { status: 'error', message: typeof fields.message === 'string' ? fields.message : `The file could not be saved (${response.status})` };
  } catch (error) {
    return { status: 'error', message: error instanceof Error ? error.message : 'The file could not be saved' };
  }
}
