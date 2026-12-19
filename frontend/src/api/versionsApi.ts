/**
 * @file versionsApi.ts
 * @description Typed calls for file versions: the list, restore, and labels ("keep forever").
 * Based on docs/api/versions.md
 *
 * Used by: the side panel's Versions tab and the inline-asset conversions.
 */
import { pb } from './client';

export interface FileVersion {
  id: string;
  created: string;
  size: number;
  mime: string;
  label: string;
  createdBy: string;
  createdByName: string;
  /** The SHA-256 of the version's blob. */
  sha: string;
  current: boolean;
}

interface VersionList {
  versions: FileVersion[];
}

/** The versions of a file, newest first. */
export async function listVersions(fileId: string): Promise<FileVersion[]> {
  return (await pb.send<VersionList>(`/api/items/${fileId}/versions`, { method: 'GET' })).versions;
}

/** Makes an old version current by adding a new one on the same blob; returns the new list. */
export async function restoreVersion(fileId: string, versionId: string): Promise<FileVersion[]> {
  return (await pb.send<VersionList>(`/api/items/${fileId}/versions/${versionId}/restore`, { method: 'POST' })).versions;
}

/** Sets (or, when empty, clears) the label of a version; returns the new list. */
export async function labelVersion(fileId: string, versionId: string, label: string): Promise<FileVersion[]> {
  return (await pb.send<VersionList>(`/api/items/${fileId}/versions/${versionId}`, { method: 'PATCH', body: { label } })).versions;
}
