/**
 * @file mediaGroupApi.ts
 * @description Live photos and bursts: the members of an item's group, Make cover and Keep only this for a burst, the URL of a motion photo's embedded video, and the live facts (meta and media group) of an item that came from a listing without them.
 * Based on docs/api/items.md (`GET /api/media/{id}/group`, `POST /api/media/{id}/cover`, `POST /api/media/{id}/keep-only`, `GET /api/media/{id}/motion`)
 *
 * Used by: the Photos tiles (live playback), Quick Look's burst bar and the delete prompt of live photos.
 */
import type { Item } from '@/items/types';
import { pb } from './client';
import { toItems } from './itemsApi';

export interface MediaGroup {
  group: string;
  /** `live`, `burst`, or '' when the item is in no group. */
  kind: string;
  /** The member the timeline shows. */
  cover: string;
  members: Item[];
}

export async function fetchMediaGroup(id: string): Promise<MediaGroup> {
  const response = await pb.send<Omit<MediaGroup, 'members'> & { members: Record<string, unknown>[] }>(`/api/media/${encodeURIComponent(id)}/group`, { method: 'GET' });
  return { ...response, members: toItems(response.members) };
}

/** Shows this frame for its burst on the timeline. */
export async function makeBurstCover(id: string): Promise<void> {
  await pb.send(`/api/media/${encodeURIComponent(id)}/cover`, { method: 'POST' });
}

/** Trashes the other frames of the burst; returns their ids so the caller can offer Undo. */
export async function keepOnlyThisFrame(id: string): Promise<string[]> {
  const response = await pb.send<{ trashed: string[] }>(`/api/media/${encodeURIComponent(id)}/keep-only`, { method: 'POST' });
  return response.trashed;
}

/** The embedded video of a motion photo; the token is the one of the still's own blob. */
export function motionUrl(id: string, token: string): string {
  return `/api/media/${encodeURIComponent(id)}/motion?t=${encodeURIComponent(token)}`;
}

/** What says whether a photo plays (`meta.motion`, `mediaGroup`), for an item whose listing left them out (the Drive sync). */
export async function fetchLiveFacts(id: string): Promise<Pick<Item, 'meta' | 'mediaGroup'>> {
  const record = await pb.collection('items').getOne<{ meta?: unknown; mediaGroup?: string }>(id, { fields: 'meta,mediaGroup' });
  return { meta: (record.meta ?? null) as Item['meta'], mediaGroup: record.mediaGroup ?? '' };
}
