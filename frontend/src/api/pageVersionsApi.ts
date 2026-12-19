/**
 * @file pageVersionsApi.ts
 * @description Typed calls for the history of a page: the snapshot list (with the virtual current version on top), a snapshot's document and text, named versions, labels, delete, restore and the leave checkpoint.
 * Based on docs/api/versions.md ("Pages")
 *
 * Used by: the page Versions tab, the snapshot preview and compare views, the page document hook (checkpoint).
 */
import { pb } from './client';

export type PageVersionKind = 'auto' | 'named' | 'leave' | 'restore-point' | 'current';

export interface PageVersion {
  /** `current` for the virtual top row (the live document). */
  id: string;
  created: string;
  createdBy: string;
  createdByName: string;
  editors: Array<{ id: string; name: string }>;
  kind: PageVersionKind;
  label: string;
  size: number;
  blocks: number;
  textLen: number;
  current: boolean;
}

export interface PageVersionPage {
  versions: PageVersion[];
  /** The cursor for the next page, or ''. */
  next: string;
}

/** The id of the virtual current version in the list. */
export const CURRENT_VERSION_ID = 'current';

/** One page of the history, newest first; the first page starts with the current version. `limit` (1 to 49) asks for fewer rows. */
export async function listPageVersions(itemId: string, after = '', limit = 0): Promise<PageVersionPage> {
  const query: Record<string, string | number> = {};
  if (after) query.after = after;
  if (limit > 0) query.limit = limit;
  return pb.send<PageVersionPage>(`/api/items/${itemId}/versions`, { method: 'GET', query });
}

/** The document of a snapshot (or of the live page for `current`), as the block map the editor takes. */
export async function fetchVersionDoc(itemId: string, versionId: string): Promise<Record<string, unknown>> {
  return pb.send<Record<string, unknown>>(`/api/items/${itemId}/versions/${versionId}/doc`, { method: 'GET' });
}

/** The plain text of a version, one block per line with a marker, for comparing. */
export async function fetchVersionText(itemId: string, versionId: string): Promise<string> {
  const response = await fetch(`/api/items/${itemId}/versions/${versionId}/text`, { headers: { Authorization: pb.authStore.token } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

/** Takes a named snapshot of the page now. */
export async function saveNamedVersion(itemId: string, label: string): Promise<PageVersion> {
  return (await pb.send<{ version: PageVersion }>(`/api/items/${itemId}/versions`, { method: 'POST', body: { label } })).version;
}

/** Names a snapshot (it is then kept); an empty label returns it to an automatic one. */
export async function labelPageVersion(itemId: string, versionId: string, label: string): Promise<PageVersion> {
  return (await pb.send<{ version: PageVersion }>(`/api/items/${itemId}/versions/${versionId}`, { method: 'PATCH', body: { label } })).version;
}

export async function deletePageVersion(itemId: string, versionId: string): Promise<void> {
  await pb.send(`/api/items/${itemId}/versions/${versionId}`, { method: 'DELETE' });
}

/** Restores a snapshot; resolves with the id of the restore point that undoes it (restore that to undo). */
export async function restorePageVersion(itemId: string, versionId: string): Promise<string> {
  return (await pb.send<{ restorePoint: string }>(`/api/items/${itemId}/versions/${versionId}/restore`, { method: 'POST' })).restorePoint;
}

/**
 * Tells the server the person is leaving the page, so it snapshots unsaved history. `keepalive` lets the request finish
 * while the tab closes (`sendBeacon` cannot carry the sign-in header). Failures are ignored: the idle snapshot covers it.
 */
export function sendCheckpoint(itemId: string): void {
  if (!pb.authStore.isValid) return;
  void fetch(`/api/items/${itemId}/versions/checkpoint`, { method: 'POST', headers: { Authorization: pb.authStore.token }, keepalive: true }).catch(() => undefined);
}
