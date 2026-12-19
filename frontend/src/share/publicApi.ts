/**
 * @file publicApi.ts
 * @description The calls of the public share page, the file request page and the public form page: plain `fetch` against `/api/public/...`, no PocketBase client and no sign-in. Also the URLs of a link's bytes, downloads and zip.
 * Based on docs/api/sharing.md
 *
 * The token is the one in the page address. Answers 401 carry `X-Drift-Password: required` (the link needs its password);
 * 404 and 410 both mean the link is not available.
 * Used by: the public share page, the file request page and the public form page.
 */
import type { ItemType } from '@/generated/itemTypes';

/** An item as the public page sees it: no document, no path, no user ids. */
export interface PublicItem {
  id: string;
  type: ItemType;
  name: string;
  /** '' for the shared item itself. */
  parent: string;
  size: number;
  mime: string;
  created: string;
  updated: string;
  /** On a page folder: the id of its index page. */
  index: string;
  icon: string;
  color: string;
  thumbHash: string;
  thumbs: Record<string, string> | null;
  nativeCount: number;
  lazyCount: number;
  currentVersion: string;
  takenAt: string;
}

export interface ShareMeta {
  passwordRequired: boolean;
  item?: PublicItem;
  allowDownload: boolean;
  /** -1 when the link has no limit. */
  downloadsLeft: number;
  expires: string;
}

export interface Crumb {
  id: string;
  name: string;
}

export interface FileSourceInfo {
  mime: string;
  size: number;
  name: string;
  version: string;
  thumbs: Record<string, string>;
}

/** A stretch of text in a page body. */
export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  href?: string;
  /** An item inside the share the text links to. */
  item?: string;
}

export interface PageBlock {
  type: string;
  depth?: number;
  checked?: boolean;
  runs?: Run[];
  src?: string;
  alt?: string;
  name?: string;
  url?: string;
  embed?: { id?: string; inShare: boolean; name?: string; type?: ItemType; mime?: string; size?: number };
}

export interface RequestMeta {
  title: string;
  message: string;
  requireName: boolean;
  maxFileSize: number;
  expires: string;
}

export class PublicError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly passwordRequired = false,
  ) {
    super(message);
  }

  /** The link is revoked, expired, over its limit or never existed. */
  get unavailable(): boolean {
    return this.status === 404 || this.status === 410;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { credentials: 'same-origin', ...init });
  } catch {
    throw new PublicError('Could not reach the server. Check your connection.', 0);
  }
  if (!response.ok) {
    let message = 'Something went wrong';
    try {
      const body = (await response.json()) as { message?: string };
      if (body.message) message = body.message;
    } catch {
      // The body was not JSON; the generic message stands.
    }
    throw new PublicError(message, response.status, response.headers.get('X-Drift-Password') === 'required');
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

const base = (token: string): string => `/api/public/s/${encodeURIComponent(token)}`;

export const fetchMeta = (token: string) => request<ShareMeta>(base(token));

export const unlock = (token: string, password: string) =>
  request<ShareMeta>(`${base(token)}/unlock`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });

export const fetchItem = (token: string, id: string) => request<{ item: PublicItem; ancestors: Crumb[] }>(`${base(token)}/items/${encodeURIComponent(id)}`);

export const fetchChildren = (token: string, id: string, cursor: string) =>
  request<{ items: PublicItem[]; next: string }>(`${base(token)}/items/${encodeURIComponent(id)}/children?limit=200&cursor=${encodeURIComponent(cursor)}`);

export const fetchSource = (token: string, id: string) => request<FileSourceInfo>(`${base(token)}/items/${encodeURIComponent(id)}/source`);

export const fetchPage = (token: string, id: string) => request<{ id: string; name: string; blocks: PageBlock[] }>(`${base(token)}/items/${encodeURIComponent(id)}/page`);

export const fetchRequestMeta = (token: string) => request<RequestMeta>(`/api/public/r/${encodeURIComponent(token)}`);

/** Where a link's URLs point; `variant` is a thumbnail size the server has made. */
export const urls = {
  content: (token: string, id: string, variant?: 's' | 'm' | 'l'): string => `${base(token)}/items/${encodeURIComponent(id)}/content${variant ? `?v=${variant}` : ''}`,
  download: (token: string, id: string): string => `${base(token)}/items/${encodeURIComponent(id)}/download`,
  zip: (token: string, ids?: readonly string[]): string => `${base(token)}/zip${ids && ids.length > 0 ? `?ids=${ids.map(encodeURIComponent).join(',')}` : ''}`,
};

/** A question of a public form, with the field settings its input needs (docs/api/sharing.md, "Public forms"). */
export interface PublicQuestion {
  id: string;
  name: string;
  type: 'text' | 'longText' | 'number' | 'checkbox' | 'select' | 'multiSelect' | 'status' | 'date' | 'rating' | 'progress' | 'url' | 'email' | 'phone' | 'attachment';
  required: boolean;
  help?: string;
  hidden?: boolean;
  default?: unknown;
  showIf?: { field: string; op: 'is' | 'isNot' | 'filled' | 'empty'; value?: unknown };
  options?: { id: string; name: string; color?: string }[];
  /** A date that keeps a time of day. */
  time?: boolean;
}

export interface PublicForm {
  title: string;
  description: string;
  submitText: string;
  thanks: string;
  submitAnother: boolean;
  /** Bytes per attached file. */
  maxFileSize: number;
  questions: PublicQuestion[];
}

/** An uploaded file of a public form: the receipt proves to the submission that it came through this link. */
export interface FormFileRef {
  blob: string;
  name: string;
  size: number;
  mime: string;
  receipt: string;
}

const formBase = (token: string): string => `/api/public/f/${encodeURIComponent(token)}`;

export const fetchForm = (token: string) => request<PublicForm>(formBase(token));

export const sendForm = (token: string, cells: Record<string, unknown>) =>
  request<{ ok: boolean }>(`${formBase(token)}/submit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cells }) });

export function uploadFormFile(token: string, file: File): Promise<FormFileRef> {
  const body = new FormData();
  body.append('file', file, file.name);
  return request<FormFileRef>(`${formBase(token)}/upload`, { method: 'POST', body });
}
