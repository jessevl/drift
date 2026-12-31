/**
 * @file storageApi.ts
 * @description The workspace storage report (used, quota, breakdown, largest files) and the version retention settings (files and pages).
 * Based on planneer@a73f6b2:frontend/src/components/layout/StorageSettings.tsx (the storage overview) and docs/api/versions.md
 *
 * Used by: the storage settings, the storage meter, items/freedSpace.
 */
import { pb } from './client';

export interface KindBytes {
  kind: string;
  count: number;
  bytes: number;
}

export interface LargestFile {
  id: string;
  name: string;
  size: number;
  mime: string;
  parent: string;
}

export interface Retention {
  keep: number;
  days: number;
  /** Days automatic page snapshots are kept (30 to 3650, default 365); named versions stay. */
  pageDays: number;
  /** Switches the page snapshot cap off. */
  keepAllPages: boolean;
}

export interface StorageReport {
  used: number;
  /** 0 means unlimited. */
  quota: number;
  breakdown: KindBytes[];
  trash: KindBytes;
  /** Deleted for good, or an old version that was thinned out, but still counted in `used` until the server has removed it. */
  clearing: KindBytes;
  /** The page snapshots (their compressed blobs), a slice of their own. */
  pageHistory: KindBytes;
  largest: LargestFile[];
  retention: Retention;
}

export function fetchStorage(workspaceId: string): Promise<StorageReport> {
  return pb.send<StorageReport>(`/api/workspaces/${workspaceId}/storage`, { method: 'GET' });
}

/** Saves the version retention of a workspace (owners and admins), keeping the other settings (the editor choice) as they are. */
export async function saveRetention(workspaceId: string, retention: Retention): Promise<void> {
  const current = await pb.collection('workspaces').getOne(workspaceId, { fields: 'settings' });
  const settings: unknown = current.settings;
  const others = typeof settings === 'object' && settings !== null && !Array.isArray(settings) ? settings : {};
  await pb.collection('workspaces').update(workspaceId, { settings: { ...others, versions: retention } });
}
