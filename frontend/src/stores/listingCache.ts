/**
 * @file listingCache.ts
 * @description The drive's listings on the device: the first page of each folder view, kept in IndexedDB (`driveListings`, at most 500 folders, least recently used out first) so opening a folder after a reload shows its rows at once, before the server has answered.
 *
 * One record per folder, holding a variant per sort, shape and filter set. Only the first page is stored: it is the page
 * the validator (ETag) covers, so a `304` makes it current. A private browsing window or a blocked database makes every
 * call a no-op; the store then works from memory alone.
 * Used by: the drive store.
 */
import Dexie, { type Table } from 'dexie';
import type { Item } from '@/items/types';

/** The first page of one view of a folder, with the validator the server gave it. */
export interface CachedListing {
  rows: Item[];
  /** The cursor of the page after these rows, or null when they are the whole folder. */
  cursor: string | null;
  etag: string;
}

/** What is stored for a folder. */
export interface CachedFolder {
  /** `<workspace>|<folder>`; the workspace root's folder is ''. */
  key: string;
  workspace: string;
  lastUsed: number;
  variants: Record<string, CachedListing>;
}

/** The most folders kept on the device. */
export const DISK_FOLDERS = 500;

class ListingDatabase extends Dexie {
  driveListings!: Table<CachedFolder, string>;

  constructor() {
    super('drift-drive');
    this.version(1).stores({ driveListings: 'key, workspace, lastUsed' });
  }
}

let database: ListingDatabase | null = null;

function db(): ListingDatabase | null {
  if (database) return database;
  try {
    database = new ListingDatabase();
  } catch {
    database = null;
  }
  return database;
}

const folderKey = (workspace: string, folder: string): string => `${workspace}|${folder}`;

/** The stored view of a folder, or null. Marks the folder as used. */
export async function readCachedListing(workspace: string, folder: string, variant: string): Promise<CachedListing | null> {
  try {
    const table = db()?.driveListings;
    const record = await table?.get(folderKey(workspace, folder));
    const hit = record?.variants[variant] ?? null;
    if (record && hit) void table?.update(record.key, { lastUsed: Date.now() }).catch(() => undefined);
    return hit;
  } catch {
    return null;
  }
}

/** Stores a view of a folder and trims the least recently used folders beyond the limit. */
export async function writeCachedListing(workspace: string, folder: string, variant: string, listing: CachedListing, limit: number = DISK_FOLDERS): Promise<void> {
  const d = db();
  if (!d) return;
  try {
    await d.transaction('rw', d.driveListings, async () => {
      const key = folderKey(workspace, folder);
      const existing = await d.driveListings.get(key);
      await d.driveListings.put({ key, workspace, lastUsed: Date.now(), variants: { ...existing?.variants, [variant]: listing } });
      const excess = (await d.driveListings.count()) - limit;
      if (excess > 0) {
        const oldest = await d.driveListings.orderBy('lastUsed').limit(excess).primaryKeys();
        await d.driveListings.bulkDelete(oldest);
      }
    });
  } catch {
    // The cache is an optimisation: a failed write only costs a slower next visit.
  }
}

/** Forgets everything stored for a workspace (sign-out). */
export async function clearCachedListings(workspace: string): Promise<void> {
  try {
    await db()?.driveListings.where('workspace').equals(workspace).delete();
  } catch {
    // see above
  }
}
