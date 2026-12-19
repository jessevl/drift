/**
 * @file downloadApi.ts
 * @description Starts downloads through the browser itself: a hidden form post to a hidden frame, so the browser's download UI shows progress and nothing is buffered in page memory.
 * Based on docs/api/downloads.md (`POST /api/items/{id}/download`, `POST /api/download/zip`, `POST /api/albums/{id}/download`, `POST /api/workspaces/{id}/export`)
 *
 * A form post cannot send the Authorization header, so the user's token travels in the form body (never the URL).
 * Used by: the item operations (Download in the selection pill, the menu and the side panel), the Versions tab, Settings > Storage (the whole workspace), and the bases import (`fetchItemBytes`, which reads a file into memory instead).
 */
import { pb } from './client';

const FRAME_NAME = 'drift-download-frame';

function ensureFrame(): void {
  if (document.querySelector(`iframe[name="${FRAME_NAME}"]`)) return;
  const element = document.createElement('iframe');
  element.name = FRAME_NAME;
  element.hidden = true;
  element.setAttribute('aria-hidden', 'true');
  element.tabIndex = -1;
  document.body.append(element);
}

function post(url: string, fields: Record<string, string>): void {
  ensureFrame();
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = url;
  form.target = FRAME_NAME;
  form.hidden = true;
  for (const [name, value] of Object.entries({ ...fields, token: pb.authStore.token })) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
  form.remove();
}

/** Downloads one item: a file's bytes (or an older `version`), or a native item's package. */
export function downloadOne(id: string, version?: string): void {
  post(`/api/items/${id}/download${version ? `?version=${encodeURIComponent(version)}` : ''}`, {});
}

/** Downloads a page as Markdown (`format=md`, the title as the first heading). Pages only: pass a page folder's index page, not the folder. */
export function downloadMarkdown(pageId: string): void {
  post(`/api/items/${pageId}/download?format=md`, {});
}

/** Downloads a selection (folders included) as one streamed zip. */
export function downloadZip(ids: readonly string[]): void {
  post('/api/download/zip', { ids: ids.join(',') });
}

/** Downloads a manual album's photos as one streamed zip named after the album. */
export function downloadAlbum(id: string): void {
  post(`/api/albums/${id}/download`, {});
}

/** Downloads every folder and file of a workspace as one streamed zip (the workspace export). */
export function downloadWorkspace(workspaceId: string): void {
  post(`/api/workspaces/${encodeURIComponent(workspaceId)}/export`, {});
}

/** The bytes of a file in the Drive, read into memory (an import reads a workbook or CSV this way). */
export async function fetchItemBytes(id: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(pb.buildURL(`/api/items/${encodeURIComponent(id)}/download`), { headers: { Authorization: pb.authStore.token }, signal });
  if (!response.ok) throw new Error(`The file could not be read (${response.status})`);
  return response.arrayBuffer();
}
