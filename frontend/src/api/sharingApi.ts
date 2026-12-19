/**
 * @file sharingApi.ts
 * @description Typed calls for links, public form links and file requests that members manage: create, list, update, revoke and remove.
 * Based on docs/api/sharing.md
 *
 * A token comes back once, when a link or request is made; the lists never hold it. The link a person copies is
 * `window.location.origin + url`.
 * Used by: the share dialog, the Shared view and the form view.
 */
import type { ItemType } from '@/generated/itemTypes';
import { pb } from './client';

export type LinkStatus = 'active' | 'expired' | 'revoked' | 'exhausted';

export interface ShareLink {
  id: string;
  item: string;
  itemName: string;
  itemType: ItemType;
  created: string;
  createdBy: string;
  /** ISO time, or '' for never. */
  expires: string;
  hasPassword: boolean;
  allowDownload: boolean;
  /** 0 is no limit. */
  downloadLimit: number;
  downloadCount: number;
  openCount: number;
  status: LinkStatus;
  /** Set on a public form link: the form view of the base it opens (`/f/<token>`). */
  formView?: string;
}

export interface FileRequest {
  id: string;
  folder: string;
  folderName: string;
  title: string;
  message: string;
  created: string;
  createdBy: string;
  expires: string;
  /** Bytes per file; 0 is no cap. */
  maxFileSize: number;
  requireName: boolean;
  receivedCount: number;
  status: Exclude<LinkStatus, 'exhausted'>;
}

export interface NewLink {
  /** RFC 3339, or omitted for never. */
  expires?: string;
  password?: string;
  allowDownload: boolean;
  downloadLimit?: number;
}

export interface NewRequest {
  title?: string;
  message?: string;
  expires?: string;
  maxFileSize?: number;
  requireName?: boolean;
}

/** What creating returns: the row and the one-time path of the public page (`/s/<token>`, `/r/<token>` or `/f/<token>`). */
export interface Created<T> {
  row: T;
  url: string;
}

export async function createLink(item: string, body: NewLink): Promise<Created<ShareLink>> {
  const response = await pb.send<{ share: ShareLink; url: string }>(`/api/items/${encodeURIComponent(item)}/shares`, { method: 'POST', body });
  return { row: response.share, url: response.url };
}

async function allItemLinks(item: string): Promise<ShareLink[]> {
  const response = await pb.send<{ items: ShareLink[] }>(`/api/items/${encodeURIComponent(item)}/shares`, { method: 'GET' });
  return response.items;
}

/** The links to an item; form links of a base are left out (the form view lists them). */
export async function fetchItemLinks(item: string): Promise<ShareLink[]> {
  return (await allItemLinks(item)).filter((link) => !link.formView);
}

/** The public form links of one form view of a base. */
export async function fetchFormLinks(base: string, view: string): Promise<ShareLink[]> {
  return (await allItemLinks(base)).filter((link) => link.formView === view);
}

/** Makes a public form link to a form view of a base; the address (`/f/<token>`) is shown once. */
export async function createFormLink(base: string, view: string, expires?: string): Promise<Created<ShareLink>> {
  const response = await pb.send<{ share: ShareLink; url: string }>(`/api/items/${encodeURIComponent(base)}/shares`, { method: 'POST', body: { formView: view, allowDownload: false, ...(expires ? { expires } : {}) } });
  return { row: response.share, url: response.url };
}

export async function updateLink(id: string, body: Partial<Pick<NewLink, 'expires' | 'allowDownload' | 'downloadLimit' | 'password'>> & { revoked?: boolean; clearPassword?: boolean }): Promise<ShareLink> {
  const response = await pb.send<{ share: ShareLink }>(`/api/shares/${encodeURIComponent(id)}`, { method: 'PATCH', body });
  return response.share;
}

export async function removeLink(id: string): Promise<void> {
  await pb.send(`/api/shares/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function createRequest(folder: string, body: NewRequest): Promise<Created<FileRequest>> {
  const response = await pb.send<{ request: FileRequest; url: string }>(`/api/folders/${encodeURIComponent(folder)}/requests`, { method: 'POST', body });
  return { row: response.request, url: response.url };
}

export async function fetchFolderRequests(folder: string): Promise<FileRequest[]> {
  const response = await pb.send<{ items: FileRequest[] }>(`/api/folders/${encodeURIComponent(folder)}/requests`, { method: 'GET' });
  return response.items;
}

export async function updateRequest(id: string, body: Partial<NewRequest> & { revoked?: boolean }): Promise<FileRequest> {
  const response = await pb.send<{ request: FileRequest }>(`/api/requests/${encodeURIComponent(id)}`, { method: 'PATCH', body });
  return response.request;
}

export async function removeRequest(id: string): Promise<void> {
  await pb.send(`/api/requests/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** The links and requests the signed-in person made in a workspace, newest first. */
export async function fetchMySharing(workspace: string): Promise<{ shares: ShareLink[]; requests: FileRequest[] }> {
  return pb.send(`/api/workspaces/${encodeURIComponent(workspace)}/sharing`, { method: 'GET' });
}
