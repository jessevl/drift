/**
 * @file linkedApi.ts
 * @description Linked folders, the server-disk folders Drive shows read-only: the folders a person sees, live directory pages, name search, Copy into Drive, the owners' choice of who sees a folder, and the URLs of files and thumbnails.
 * Based on docs/api/linked.md
 *
 * Used by: the linked store, the linked-folder view and the file viewers.
 */
import { pb } from './client';

export interface LinkedIndex {
  indexing: boolean;
  indexedAt: string;
  count: number;
  truncated: boolean;
}

export interface LinkedFolder {
  name: string;
  readOnly: true;
  index: LinkedIndex;
}

export interface LinkedEntry {
  name: string;
  /** Relative to the linked folder, slash-separated. */
  path: string;
  type: 'folder' | 'file';
  size: number;
  modified: string;
  mime: string;
}

export interface LinkedPage {
  entries: LinkedEntry[];
  total: number;
  offset: number;
}

export type LinkedSortBy = 'name' | 'size' | 'updated' | 'kind';

export interface LinkedSort {
  by: LinkedSortBy;
  dir: 'asc' | 'desc';
}

/** What every refused write says; the toolbar shows the same words. */
export const LINKED_READ_ONLY = "Read-only. Lives on the server's disk.";

const base = (workspace: string, name: string): string => `/api/linked/${workspace}/${encodeURIComponent(name)}`;

export async function fetchLinkedFolders(workspace: string): Promise<LinkedFolder[]> {
  const response = await pb.send<{ folders: LinkedFolder[] }>('/api/linked', { method: 'GET', query: { workspace } });
  return response.folders;
}

export function fetchLinkedPage(workspace: string, name: string, options: { path: string; sort: LinkedSort; offset: number; limit: number }): Promise<LinkedPage> {
  return pb.send<LinkedPage>(`${base(workspace, name)}/entries`, {
    method: 'GET',
    query: { path: options.path, sort: options.sort.by, dir: options.sort.dir, offset: options.offset, limit: options.limit },
  });
}

export async function searchLinked(workspace: string, name: string, q: string): Promise<LinkedEntry[]> {
  const response = await pb.send<{ entries: LinkedEntry[] }>(`${base(workspace, name)}/search`, { method: 'GET', query: { q, limit: 100 } });
  return response.entries;
}

/** Tells the server the folder was opened, so it refreshes its name index when that is stale. */
export async function openLinked(workspace: string, name: string): Promise<void> {
  await pb.send(`${base(workspace, name)}/open`, { method: 'POST' });
}

export async function fetchLinkedToken(workspace: string, name: string): Promise<string> {
  const response = await pb.send<{ token: string }>(`${base(workspace, name)}/token`, { method: 'POST' });
  return response.token;
}

/** Starts Copy into Drive of a file or folder into the Drive folder `parent` ('' is the root). Returns the job's id. */
export async function startLinkedCopy(workspace: string, name: string, path: string, parent: string): Promise<string> {
  const response = await pb.send<{ job: string }>(`${base(workspace, name)}/copy`, { method: 'POST', body: { path, parent } });
  return response.job;
}

/** Owners only: the ids of the members (besides owners) who see the folder. */
export async function fetchLinkedAccess(workspace: string, name: string): Promise<string[]> {
  const response = await pb.send<{ users: string[] }>(`${base(workspace, name)}/access`, { method: 'GET' });
  return response.users;
}

export async function saveLinkedAccess(workspace: string, name: string, users: readonly string[]): Promise<string[]> {
  const response = await pb.send<{ users: string[] }>(`${base(workspace, name)}/access`, { method: 'PUT', body: { users } });
  return response.users;
}

/** The URL of a file's bytes (or its download) with a folder token, for `<img>`, `<video>` and links. */
export function linkedFileUrl(workspace: string, name: string, path: string, token: string, download = false): string {
  const query = `path=${encodeURIComponent(path)}&t=${encodeURIComponent(token)}`;
  return `${base(workspace, name)}/file?${query}${download ? '&download=1' : ''}`;
}

export function linkedThumbUrl(workspace: string, name: string, path: string, token: string, size: 's' | 'm' | 'l'): string {
  return `${base(workspace, name)}/thumb?path=${encodeURIComponent(path)}&v=${size}&t=${encodeURIComponent(token)}`;
}
