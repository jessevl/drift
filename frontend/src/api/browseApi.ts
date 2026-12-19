/**
 * @file browseApi.ts
 * @description The duplicate finder: identical files, the same photo in different files, and similar shots of one moment, with the keep and "not duplicates" actions and the counts of the tabs. (Recent, Starred, the trash and "opened" are in homeApi.)
 * Based on docs/api/items.md (`GET /api/duplicates`, `/summary`, `/keep`, `/dismiss`)
 *
 * Used by: the Duplicates view.
 */
import type { Item } from '@/items/types';
import { pb } from './client';
import { toItems } from './itemsApi';

export interface DuplicateGroup {
  blob: string;
  sha256: string;
  size: number;
  count: number;
  /** The copy to keep: a favorite or one in albums, else the earliest upload. */
  suggested: string;
  items: Item[];
}

export interface DuplicatePage {
  groups: DuplicateGroup[];
  nextCursor: string | null;
}

type RawGroup = Omit<DuplicateGroup, 'items'> & { items: Record<string, unknown>[] };

export async function fetchDuplicates(workspace: string, cursor?: string, blob?: string): Promise<DuplicatePage> {
  const response = await pb.send<{ groups: RawGroup[]; nextCursor: string | null }>('/api/duplicates', { query: { workspace, ...(cursor ? { cursor } : {}), ...(blob ? { blob } : {}) } });
  return { groups: response.groups.map((g) => ({ ...g, items: toItems(g.items) })), nextCursor: response.nextCursor };
}

/** Trashes every other file with the same content as `keep`; returns the ids, so the caller can offer Undo. */
export async function keepOneDuplicate(keep: string): Promise<string[]> {
  const response = await pb.send<{ trashed: string[] }>('/api/duplicates/keep', { method: 'POST', body: { item: keep } });
  return response.trashed;
}

export type DuplicateKind = 'identical' | 'same' | 'similar';

/** What one member of a same-photo or similar group shows next to its name. */
export interface PhotoFacts {
  pixels: number;
  favorite: boolean;
  albums: number;
  date: boolean;
  gps: boolean;
}

/** A group of look-alike photos (the same photo in different files, or shots of one moment). */
export interface PhotoGroup {
  /** The newest member's id. */
  id: string;
  kind: 'same' | 'similar';
  suggested: string;
  count: number;
  /** What trashing everything but the suggested copy frees. */
  bytes: number;
  items: Item[];
  /** Per member, in the order of `items`. */
  facts: PhotoFacts[];
}

export interface PhotoGroupPage {
  groups: PhotoGroup[];
  nextCursor: string | null;
}

export async function fetchPhotoGroups(workspace: string, kind: 'same' | 'similar', cursor?: string): Promise<PhotoGroupPage> {
  const response = await pb.send<{ groups: (Omit<PhotoGroup, 'items'> & { items: Record<string, unknown>[] })[]; nextCursor: string | null }>('/api/duplicates', {
    query: cursor ? { workspace, kind, cursor } : { workspace, kind },
  });
  return { groups: response.groups.map((g) => ({ ...g, items: toItems(g.items) })), nextCursor: response.nextCursor };
}

export interface DuplicateSummary {
  identical: { groups: number; bytes: number };
  same: { groups: number; bytes: number };
  similar: { groups: number; bytes: number };
  /** More groups exist than the count looked at. */
  capped: boolean;
}

export function fetchDuplicateSummary(workspace: string): Promise<DuplicateSummary> {
  return pb.send<DuplicateSummary>('/api/duplicates/summary', { query: { workspace } });
}

export interface DuplicateCount {
  /** Groups waiting for review across the three tabs; null while the first count runs. */
  groups: number | null;
  capped: boolean;
}

/** The cached figure of the Duplicates row (never a scan on the request). */
export function fetchDuplicateCount(workspace: string): Promise<DuplicateCount> {
  return pb.send<DuplicateCount>('/api/duplicates/count', { query: { workspace } });
}

/** Keeps `keep`, trashes the `others` of its group; their favorites and album places move to `keep` first. Returns the trashed ids for Undo. */
export async function keepPhoto(keep: string, others: readonly string[]): Promise<string[]> {
  const response = await pb.send<{ trashed: string[] }>('/api/duplicates/keep', { method: 'POST', body: { item: keep, others } });
  return response.trashed;
}

/** "Not duplicates": these photos are not shown together again. */
export async function dismissPhotos(workspace: string, items: readonly string[]): Promise<void> {
  await pb.send('/api/duplicates/dismiss', { method: 'POST', body: { workspace, items } });
}
