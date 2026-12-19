/**
 * @file table.ts
 * @description The pure side of presence: the table of who has an item open (one entry per sending tab), recording a message, a leave, and dropping people who went quiet. No React, no network.
 * Based on docs/api/presence.md (POST /api/items/{id}/presence)
 *
 * Used by: the presence session, its tests.
 */
import type { PresenceMessage } from '@/api/itemsApi';

/** How long a tab stays in the table without a message (ms). Longer than two heartbeats, so one lost message does not drop anyone. */
export const PRESENCE_TTL_MS = 12000;

export interface Peer {
  /** Per sending tab: one user with two tabs is two peers. */
  key: string;
  user: string;
  name: string;
  x: number;
  y: number;
  tool: string;
  state: Record<string, unknown> | null;
  seenAt: number;
}

export interface PresentPerson {
  user: string;
  name: string;
}

export type PeerTable = ReadonlyMap<string, Peer>;

/** Records a message: a new or moved peer, or a leave. Messages from this tab are ignored. */
export function applyPresence(table: PeerTable, message: PresenceMessage, ownTab: string, now: number): Map<string, Peer> {
  const next = new Map(table);
  if (message.from === ownTab) return next;
  if (message.leave) {
    next.delete(message.from);
    return next;
  }
  next.set(message.from, { key: message.from, user: message.user, name: message.name, x: message.x, y: message.y, tool: message.tool, state: message.state ?? null, seenAt: now });
  return next;
}

/** The table without the peers that have been quiet for longer than the time to live. */
export function dropStale(table: PeerTable, now: number, ttl: number = PRESENCE_TTL_MS): Map<string, Peer> {
  return new Map([...table].filter(([, peer]) => now - peer.seenAt <= ttl));
}

/** The people here, one entry per user (a second tab of the same user is not a second face), in a stable order. */
export function peopleOf(table: PeerTable): PresentPerson[] {
  const seen = new Map<string, Peer>();
  for (const peer of table.values()) if (!seen.has(peer.user)) seen.set(peer.user, peer);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.user.localeCompare(b.user)).map(({ user, name }) => ({ user, name }));
}
