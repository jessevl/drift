/**
 * @file usePresence.ts
 * @description Who has an item open, and this person's own announcement: `usePresence(itemId)` joins the item's shared presence session (one subscription per item and tab, however many components ask), returns the people and peers, and publishes a pointer or state payload. Sessions are reference-counted; the last user leaves the item.
 * Based on docs/api/presence.md (POST /api/items/{id}/presence)
 *
 * Used by: the docked bar's avatar stack, the whiteboard canvas (cursors), the page editor (cursors).
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { isLocalOnly } from '@/lib/serverKnown';
import { sendPresence, subscribeToPresence } from '@/api/itemsApi';
import { PresenceSession, type PresenceSnapshot, type PresenceTransport, type PresenceUpdate } from './session';

const NONE: PresenceSnapshot = { peers: new Map(), people: [] };
const noSubscribe = () => () => undefined;
const noSnapshot = () => NONE;

// An item the server has not seen yet has nobody to announce to (and the request would answer 404).
const apiTransport: PresenceTransport = { subscribe: subscribeToPresence, send: (itemId, body) => (isLocalOnly(itemId) ? Promise.resolve() : sendPresence(itemId, body)) };

interface Entry {
  session: PresenceSession;
  holders: number;
  announcers: number;
}

// A session object per item the tab has shown; it only listens while someone holds it.
const entries = new Map<string, Entry>();
let tabId: string | null = null;

/** One id per browser tab, shared by every session, so a tab never counts as another person to itself. */
function ownTab(): string {
  tabId ??= crypto.randomUUID();
  return tabId;
}

function entryFor(itemId: string, transport: PresenceTransport, tab: string): Entry {
  let entry = entries.get(itemId);
  if (!entry) {
    entry = { session: new PresenceSession(itemId, transport, tab), holders: 0, announcers: 0 };
    entries.set(itemId, entry);
  }
  return entry;
}

/** A hold on an item's session; release it when done. `announce` makes this person visible to the others while any holder asks for it. */
export interface PresenceHold {
  session: PresenceSession;
  announce: (on: boolean) => void;
  release: () => void;
}

export function acquirePresence(itemId: string, transport: PresenceTransport = apiTransport, tab: string = ownTab()): PresenceHold {
  const entry = entryFor(itemId, transport, tab);
  if (entry.holders === 0) entry.session.open();
  entry.holders++;
  let announcing = false;
  let released = false;
  const announce = (on: boolean) => {
    if (released || on === announcing) return;
    announcing = on;
    entry.announcers += on ? 1 : -1;
    entry.session.setAnnouncing(entry.announcers > 0);
  };
  return {
    session: entry.session,
    announce,
    release: () => {
      if (released) return;
      announce(false);
      released = true;
      entry.holders--;
      if (entry.holders === 0) entry.session.close();
    },
  };
}

/** Test hook: closes and forgets every session. */
export function resetPresenceForTests(): void {
  for (const entry of entries.values()) entry.session.close();
  entries.clear();
  tabId = null;
}

export interface UsePresence extends PresenceSnapshot {
  /** Publishes this person's pointer or state; a no-op while not announced. */
  publish: (update: PresenceUpdate) => void;
}

/** `announce` false only watches: the others do not see this person, and nothing is published. */
export function usePresence(itemId: string | null, announce = true): UsePresence {
  const session = itemId ? entryFor(itemId, apiTransport, ownTab()).session : null;
  useEffect(() => {
    if (!itemId) return undefined;
    const hold = acquirePresence(itemId);
    hold.announce(announce);
    return hold.release;
  }, [itemId, announce]);
  const snapshot = useSyncExternalStore(session?.subscribe ?? noSubscribe, session?.getSnapshot ?? noSnapshot);
  const publish = useCallback((update: PresenceUpdate) => session?.publish(update), [session]);
  return { ...snapshot, publish };
}
