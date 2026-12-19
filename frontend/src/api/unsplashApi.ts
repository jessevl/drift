/**
 * @file unsplashApi.ts
 * @description Typed calls for the Unsplash proxy (`GET /api/unsplash/search`, `POST /api/unsplash/download`), used by the cover picker.
 * Based on planneer@a73f6b2:frontend/src/api/pagesApi.ts (the Unsplash calls) and docs/api/unsplash.md
 *
 * Used by: the cover picker.
 */
import { pb } from './client';

export interface UnsplashPhoto {
  id: string;
  description: string | null;
  alt_description: string | null;
  urls: { small: string; regular: string };
  links: { download_location: string };
  user: { name: string; links: { html: string } };
}

export async function searchUnsplash(query: string, page = 1): Promise<UnsplashPhoto[]> {
  const response = await pb.send<{ results: UnsplashPhoto[] }>('/api/unsplash/search', { query: { query, page, per_page: 12, orientation: 'landscape' } });
  return response.results;
}

/** The photo's bytes, after the server has reported the download to Unsplash. */
export async function downloadUnsplashPhoto(photo: UnsplashPhoto): Promise<File> {
  const response = await fetch(`${pb.baseURL}/api/unsplash/download`, {
    method: 'POST',
    headers: { Authorization: pb.authStore.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ downloadUrl: photo.links.download_location }),
  });
  if (!response.ok) throw new Error('The photo could not be downloaded');
  const blob = await response.blob();
  return new File([blob], `unsplash-${photo.id}.jpg`, { type: blob.type });
}
