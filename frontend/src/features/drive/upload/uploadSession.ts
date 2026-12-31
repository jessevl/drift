/**
 * @file uploadSession.ts
 * @description What an upload remembers over a reload besides its files: how many have finished, whether it is paused, and the answer given for every name conflict; and which open tab the waiting files belong to, so two tabs never upload the same ones.
 *
 * A tab proves that it is open with a Web Lock, which the browser drops when the tab goes away, however it goes. Pages
 * without HTTPS have no locks; there a time stamp stands in, which a closing tab withdraws. Should two tabs still send
 * one file, the server stores it once, because both send the same id.
 * Used by: the upload manager.
 */
import { generateId } from '@/api/client';
import { claimDriveFiles } from '@/sync/uploadQueue';
import type { QueuedFile } from '@/sync/offlineDb';
import type { ConflictMode } from '@/api/uploadsApi';
import type { EarlierUploads } from '@/stores/uploadStore';

const PREFIX = 'drift-uploads-';
const CLAIM_LOCK = 'drift-uploads-claim';
const BEAT_MS = 10_000;
/** Browsers slow the timers of background tabs down to one a minute. */
const SILENT_AFTER_MS = 150_000;

export interface SessionRecord extends EarlierUploads {
  paused: boolean;
  conflict: Exclude<ConflictMode, 'ask'> | null;
  /** Files that are counted already although their row may still be on the device. */
  over: string[];
}

export interface UploadSession {
  readonly owner: string;
  /** The waiting files no other tab works on, now this tab's. */
  claim: () => Promise<QueuedFile[]>;
  /** What the tabs those files came from had recorded; null when there is nothing. */
  adopted: () => SessionRecord | null;
  /** Whether other tabs still had files at the last claim. */
  othersBusy: () => boolean;
  save: (record: SessionRecord) => void;
  clear: () => void;
}

type Stored = Partial<SessionRecord> & { seen?: number };

function read(key: string): Stored | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as unknown;
    return typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

function write(key: string, value: Stored | null): void {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {
    // Storage is full or off: the counts start over after a reload, the files do not.
  }
}

const storedKeys = (): string[] => {
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(PREFIX));
  } catch {
    return [];
  }
};

export function createUploadSession(): UploadSession {
  const owner = generateId();
  const key = PREFIX + owner;
  const locks = typeof navigator === 'undefined' ? undefined : (navigator.locks as LockManager | undefined);
  let record: SessionRecord | null = null;
  let taken: SessionRecord | null = null;
  let others = 0;
  let open: Promise<void> | null = null;

  const beat = () => write(key, { ...record, seen: Date.now() });

  /** Shows the other tabs that this one is open. */
  const start = (): Promise<void> => {
    open ??= new Promise((resolve) => {
      if (locks) {
        // Held until the tab is gone.
        locks.request(key, () => new Promise<void>(() => resolve())).catch(() => resolve());
        return;
      }
      beat();
      setInterval(beat, BEAT_MS);
      window.addEventListener('pagehide', () => write(key, { ...record, seen: 0 }));
      window.addEventListener('pageshow', beat);
      resolve();
    });
    return open;
  };

  const alive = async (): Promise<Set<string>> => {
    if (locks) {
      const { held = [] } = await locks.query();
      return new Set(held.flatMap(({ name }) => (name?.startsWith(PREFIX) ? [name.slice(PREFIX.length)] : [])));
    }
    const now = Date.now();
    return new Set(storedKeys().filter((k) => now - (read(k)?.seen ?? 0) < SILENT_AFTER_MS).map((k) => k.slice(PREFIX.length)));
  };

  const claim = async (): Promise<QueuedFile[]> => {
    const living = await alive();
    const claimed = await claimDriveFiles(owner, living);
    others = claimed.others;
    taken = null;
    for (const other of storedKeys()) {
      if (other === key || living.has(other.slice(PREFIX.length))) continue;
      const left = read(other);
      write(other, null);
      if (!left || claimed.rows.length === 0) continue;
      const sum: SessionRecord = taken ?? { done: 0, skipped: 0, bytes: 0, paused: false, conflict: null, over: [] };
      taken = {
        done: sum.done + (left.done ?? 0),
        skipped: sum.skipped + (left.skipped ?? 0),
        bytes: sum.bytes + (left.bytes ?? 0),
        paused: sum.paused || left.paused === true,
        conflict: left.conflict ?? sum.conflict,
        over: [...sum.over, ...(left.over ?? [])],
      };
    }
    return claimed.rows;
  };

  return {
    owner,
    claim: async () => {
      await start();
      return locks ? locks.request(CLAIM_LOCK, claim) : claim();
    },
    adopted: () => taken,
    othersBusy: () => others > 0,
    save: (next) => {
      record = next;
      void start();
      write(key, locks ? next : { ...next, seen: Date.now() });
    },
    clear: () => {
      record = null;
      if (locks || !open) write(key, null);
      else beat();
    },
  };
}
