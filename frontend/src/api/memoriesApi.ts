/**
 * @file memoriesApi.ts
 * @description The Memories calls: the cards (`GET /api/memories`, the top eight or all of them), a memory's photos (`GET /api/memories/{id}/items`, in story order for Highlights), hiding one (`POST /api/memories/{id}/hide`) and saving one as an album.
 * Based on docs/api/memories.md
 *
 * The browser revalidates the card list with its ETag on its own (`Cache-Control: private, no-cache`).
 * Used by: memoriesStore, the story viewer.
 */
import type { Item } from "@/items/types";
import { browserTimeZone, TZ_HEADER } from "@/lib/timeZone";
import { pb } from "./client";
import { toItem, toItems } from "./itemsApi";

export type MemoryKind = "on-this-day" | "trip" | "highlights";

/** A memory as the server describes it (without its photos). */
export interface MemorySummary {
  id: string;
  kind: MemoryKind;
  /** The small line above the title: "On this day", "Trip", "Highlights". */
  kicker: string;
  title: string;
  itemCount: number;
  /** Database time stamps of the memory's first moment and the end of its last day. */
  startAt: string;
  endAt: string;
}

export interface MemoryCard extends MemorySummary {
  /** The photo whose thumbnail fills the card; null when the server sent none. */
  cover: Item | null;
}

interface RawSummary extends MemorySummary {
  cover?: Record<string, unknown>;
}

export async function fetchMemories(
  workspace: string,
  all = false,
): Promise<MemoryCard[]> {
  const query: Record<string, string> = { workspace };
  if (all) query.all = "1";
  // The server reads "today" in the person's chosen zone, else in the browser's (sent here).
  const zone = browserTimeZone();
  const response = await pb.send<{ memories: RawSummary[] }>("/api/memories", {
    query,
    headers: zone ? { [TZ_HEADER]: zone } : {},
    requestKey: null,
  });
  return response.memories.map(({ cover, ...summary }) => ({
    ...summary,
    cover: cover ? toItem(cover) : null,
  }));
}

export interface MemoryPage {
  memory: MemorySummary;
  items: Item[];
  nextCursor: string | null;
}

export async function fetchMemoryItems(
  id: string,
  cursor?: string,
  limit = 120,
): Promise<MemoryPage> {
  const query: Record<string, string | number> = { limit };
  if (cursor) query.cursor = cursor;
  const response = await pb.send<{
    memory: MemorySummary;
    items: Record<string, unknown>[];
    nextCursor: string | null;
  }>(`/api/memories/${encodeURIComponent(id)}/items`, {
    query,
    requestKey: null,
  });
  return {
    memory: response.memory,
    items: toItems(response.items),
    nextCursor: response.nextCursor ?? null,
  };
}

/** Saves a memory as an album: a smart album that follows its rules, or with `snapshot` a manual one holding its photos. Returns the album's id. */
export async function saveMemoryAsAlbum(id: string, snapshot = false): Promise<string> {
  const response = await pb.send<{ id: string }>(
    `/api/memories/${encodeURIComponent(id)}/save-album`,
    { method: "POST", body: { snapshot }, requestKey: null },
  );
  return response.id;
}

export async function hideMemory(id: string): Promise<void> {
  await pb.send(`/api/memories/${encodeURIComponent(id)}/hide`, {
    method: "POST",
    requestKey: null,
  });
}
