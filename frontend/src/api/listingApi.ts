/**
 * @file listingApi.ts
 * @description The folder listing as the drive store needs it: server-side filters, the shape a view mode needs, conditional requests (ETag, 304) and the per-type counts of the tab pills.
 * Based on docs/api/items.md (`GET /api/folders/{id}/children`, `GET /api/folders/{id}/counts`)
 *
 * `pb.send` hides response headers and the status of a 304, so the request passes its own `fetch` to read them.
 * Used by: the drive store, the folder counts hook.
 */
import type { Item, ItemType } from '@/items/types';
import { pb } from './client';
import { toItems } from './itemsApi';

/** Which columns a listing carries (see docs/api/items.md, "Shapes"). */
export type ListingShape = 'compact' | 'tiles' | 'full';

/** The filters the server applies, in the server's words. All optional; values inside one filter are alternatives. */
export interface ListingFilters {
  types?: ItemType[];
  /** Glyph kinds: `image`, `pdf`, `page`, ... */
  kinds?: string[];
  /** `today`, `week`, `month` or `year`. */
  modified?: string;
  /** User ids (who last changed the item). */
  by?: string[];
  tags?: string[];
  /** Extensions with or without the dot. */
  ext?: string[];
}

/** The orders the server lists in. Manual order is a client-side order the merge applies. */
export type ListingSortField = 'name' | 'updated' | 'created' | 'kind' | 'size';

export interface ListingRequest {
  /** A folder id, or `root`. */
  folder: string;
  workspace: string;
  sort: ListingSortField;
  dir: 'asc' | 'desc';
  /** `false` lists folders among the files in the sort order (`folders=mixed`); the default lists them first. */
  foldersFirst?: boolean;
  limit: number;
  cursor?: string;
  shape: ListingShape;
  filters?: ListingFilters;
}

export type ListingResponse =
  | { notModified: true; etag: string }
  | { notModified: false; etag: string; items: Item[]; nextCursor: string | null };

/** The `view` parameter that selects each shape. */
const VIEW_OF_SHAPE: Record<ListingShape, string> = { compact: 'table', tiles: 'grid', full: 'cards' };

/** The query string parameters of a filter set, without empty ones. */
export function filterParams(filters: ListingFilters | undefined): Record<string, string> {
  const params: Record<string, string> = {};
  if (!filters) return params;
  if (filters.types?.length) params.types = filters.types.join(',');
  if (filters.kinds?.length) params.kinds = filters.kinds.join(',');
  if (filters.modified && filters.modified !== 'any') params.modified = filters.modified;
  if (filters.by?.length) params.by = filters.by.join(',');
  if (filters.tags?.length) params.tags = filters.tags.join(',');
  if (filters.ext?.length) params.ext = filters.ext.join(',');
  return params;
}

/**
 * One page of a folder's children. With the `etag` of a copy the caller holds, an unchanged listing answers
 * `notModified` and nothing is read or sent.
 */
export async function fetchListing(request: ListingRequest, etag?: string): Promise<ListingResponse> {
  const query: Record<string, string | number> = {
    sort: request.sort,
    dir: request.dir,
    limit: request.limit,
    view: VIEW_OF_SHAPE[request.shape],
    ...filterParams(request.filters),
  };
  if (request.folder === 'root') query.workspace = request.workspace;
  if (request.foldersFirst === false) query.folders = 'mixed';
  if (request.cursor) query.cursor = request.cursor;

  let status = 0;
  let responseTag = '';
  const response = await pb.send<{ items?: Record<string, unknown>[]; nextCursor?: string | null }>(`/api/folders/${request.folder}/children`, {
    query,
    headers: etag ? { 'If-None-Match': etag } : {},
    // The HTTP cache is not used: the drive store keeps its own copies (memory and IndexedDB) and their validators.
    cache: 'no-store',
    fetch: async (url, config) => {
      const result = await fetch(url, config);
      status = result.status;
      responseTag = result.headers.get('ETag') ?? '';
      return result;
    },
  });
  if (status === 304) return { notModified: true, etag: etag ?? responseTag };
  return { notModified: false, etag: responseTag, items: toItems(response.items ?? []), nextCursor: response.nextCursor ?? null };
}

/** The numbers on a folder's tab pills, by listed type, with the filters applied (the tab itself never counts). */
export async function fetchFolderCounts(folder: string, workspace: string, filters: ListingFilters | undefined): Promise<Record<string, number>> {
  const query: Record<string, string> = { ...filterParams({ ...filters, types: undefined }) };
  if (folder === 'root') query.workspace = workspace;
  return pb.send<Record<string, number>>(`/api/folders/${folder}/counts`, { query });
}
