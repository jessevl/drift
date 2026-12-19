/**
 * @file searchApi.ts
 * @description The server search endpoint (`GET /api/search`), for search-as-you-type on names.
 * Based on planneer@a73f6b2:frontend/src/api/searchApi.ts
 *
 * Names only for search-as-you-type (`searchItemNames`); the full search (names, content with snippets, tasks, records of bases when asked, scopes and filters) for the palette (`searchWorkspace`).
 * Used by: the command palette, the destination picker, the search results page.
 */
import type { ItemType } from '@/generated/itemTypes';
import { getTodayISO } from '@/lib/dateUtils';
import { pb } from './client';

export interface SearchHit {
  id: string;
  name: string;
  type: ItemType;
  parent: string;
  path: string;
  /** Names of the folders above the item, outermost first. */
  folders?: string[];
  icon: string;
  color: string;
  /** How it was found: by its name, by one of its tags, or inside its text. */
  match: 'name' | 'tag' | 'content';
  /** HTML-safe text with `<mark>` around the hits (render with HighlightedText). */
  snippet?: string;
  mime?: string;
  /** A photo's or video's thumbnails (size to path), so its row can show it. */
  thumbs?: Record<string, string>;
  size?: number;
  updated?: string;
  updatedBy?: string;
}

export interface TaskHit {
  id: string;
  title: string;
  titleSnippet: string;
  descriptionSnippet: string;
  dueDate: string;
  list: string;
  listName: string;
  completed: boolean;
}

/** A record of a base that matched (`include=rows`): records are never items, so they are their own group. */
export interface RowHit {
  id: string;
  base: string;
  baseName: string;
  /** The record's primary value. */
  title: string;
  fieldName: string;
  /** HTML-safe text of the matching cell with `<mark>` around the hit. */
  snippet: string;
}

export interface SearchRequest {
  /** A folder id: only items below it. */
  scope?: string;
  /** Glyph kinds (pdf, image, page, ...). */
  kinds?: string[];
  /** User ids of the last editor. */
  people?: string[];
  modified?: string;
  /** `soon`: only open tasks due in the next week; items are left out. */
  due?: 'soon';
  limit?: number;
  include?: Array<'names' | 'content' | 'tasks' | 'rows'>;
  signal?: AbortSignal;
}

/** Items whose name matches the query, optionally only of some types. Names only: that part of the search is built for as-you-type. */
export async function searchItemNames(workspace: string, query: string, limit = 8, types?: ItemType[]): Promise<SearchHit[]> {
  const params: Record<string, string | number> = { q: query, workspace, include: 'names', limit };
  if (types?.length) params.types = types.join(',');
  const response = await pb.send<{ items: SearchHit[] }>('/api/search', { query: params });
  return response.items;
}

/** The full search: names, then document text with snippets, then tasks. Tasks are left out while a filter is set. An empty query with filters lists the newest matching items. */
export async function searchWorkspace(workspace: string, query: string, request: SearchRequest = {}): Promise<{ items: SearchHit[]; tasks: TaskHit[]; rows: RowHit[] }> {
  const params: Record<string, string | number> = { q: query, workspace, limit: request.limit ?? 30 };
  if (request.scope) params.scope = request.scope;
  if (request.kinds?.length) params.kinds = request.kinds.join(',');
  if (request.people?.length) params.by = request.people.join(',');
  if (request.modified && request.modified !== 'any') params.modified = request.modified;
  // The client's own date starts the window, so "due soon" is right near midnight outside UTC.
  if (request.due) {
    params.due = request.due;
    params.today = getTodayISO();
  }
  if (request.include?.length) params.include = request.include.join(',');
  const response = await pb.send<{ items: SearchHit[]; tasks: TaskHit[]; rows?: RowHit[] }>('/api/search', { query: params, signal: request.signal });
  return { items: response.items, tasks: response.tasks, rows: response.rows ?? [] };
}
