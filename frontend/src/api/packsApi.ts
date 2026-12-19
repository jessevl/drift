/**
 * @file packsApi.ts
 * @description The data packs and the Photos server settings: list the packs with their state and progress, start or remove a download (`/api/packs`, server owner only), and read or save the street-name service and the map background (`/api/photos/settings`).
 * Based on docs/api/packs.md
 *
 * Used by: Settings › Photos (place names, map).
 */
import { pb } from "./client";

export type PackState = "available" | "installing" | "installed" | "failed";

export interface PackFile {
  name: string;
  size: number;
  /** Set when the file is only fetched for an option ("languages"). */
  needs?: string;
  /** Verified, processed and then deleted: counts toward the download, not toward the disk. */
  transient?: boolean;
}

export interface PackInfo {
  name: string;
  title: string;
  description: string;
  version: string;
  licence: string;
  attribution: string;
  /** ISO 639-1 codes an install may ask for. */
  languages?: string[];
  files: PackFile[];
  state: PackState;
  installedVersion?: string;
  options: { languages?: string[] };
  error?: string;
  /** Bytes on disk once installed. */
  bytes: number;
  /** Bytes fetched so far and expected while installing. */
  done: number;
  total: number;
  offlineFiles?: string[];
}

export interface PackList {
  packs: PackInfo[];
  /** DRIFT_PACKS_DIR is set. */
  offlineDir: boolean;
  /** DRIFT_PACKS_URL is set. */
  mirror: boolean;
}

export const fetchPacks = (): Promise<PackList> => pb.send<PackList>("/api/packs", { requestKey: null });

export const startPackDownload = (name: string, languages: readonly string[] = []): Promise<PackInfo> =>
  pb.send<PackInfo>(`/api/packs/${encodeURIComponent(name)}/download`, { method: "POST", body: { languages }, requestKey: null });

export const removePack = (name: string): Promise<PackInfo> =>
  pb.send<PackInfo>(`/api/packs/${encodeURIComponent(name)}/remove`, { method: "POST", requestKey: null });

/** The bytes a download fetches for the chosen languages (the manifest's selected files). */
export function downloadSize(pack: PackInfo, languages: readonly string[]): number {
  return pack.files.filter((f) => !f.needs || (f.needs === "languages" && languages.length > 0)).reduce((sum, f) => sum + f.size, 0);
}

/** The bytes left on disk after the install (transient files are deleted). */
export function diskSize(pack: PackInfo): number {
  return pack.files.filter((f) => !f.needs && !f.transient).reduce((sum, f) => sum + f.size, 0);
}

export type BasemapMode = "osm" | "outline";

export interface Basemap {
  mode: BasemapMode;
}

export interface PhotosSettings {
  /** The caller is the server owner. */
  canManage: boolean;
  service: { enabled: boolean; url?: string; kind?: "nominatim" | "photon"; cachedCells?: number };
  basemap: Basemap;
}

export const fetchPhotosSettings = (): Promise<PhotosSettings> => pb.send<PhotosSettings>("/api/photos/settings", { requestKey: null });

export const savePhotosSettings = (patch: { service?: { url: string; kind: "nominatim" | "photon" }; basemap?: Basemap }): Promise<PhotosSettings> =>
  pb.send<PhotosSettings>("/api/photos/settings", { method: "PUT", body: patch, requestKey: null });
