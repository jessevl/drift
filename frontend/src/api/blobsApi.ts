/**
 * @file blobsApi.ts
 * @description Download tokens for blobs: one call covers a whole page of thumbnails, so an `<img>` can load them without an Authorization header.
 * Based on docs/api/blobs.md (`POST /api/blobs/tokens`)
 *
 * Used by: the thumbnail token store.
 */
import { pb } from './client';

/** Tokens for the hashes the caller may read (at most 200 per call); the others are left out. Valid for an hour. */
export async function fetchBlobTokens(hashes: readonly string[]): Promise<Record<string, string>> {
  const response = await pb.send<{ tokens: Record<string, string> }>('/api/blobs/tokens', { method: 'POST', body: { hashes } });
  return response.tokens;
}
