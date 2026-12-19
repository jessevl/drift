/**
 * @file usePhotosData.ts
 * @description Loads what Settings › Photos shows: the data packs (server owner only; anyone else gets none) and the Photos settings, and polls the packs every two seconds while one is installing.
 * Used by: PhotosSettings and its sections.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchPacks, fetchPhotosSettings, type PackInfo, type PackList, type PhotosSettings } from "@/api/packsApi";

export interface PhotosData {
  packs: PackInfo[];
  /** DRIFT_PACKS_DIR or DRIFT_PACKS_URL is set: downloads may not use the internet. */
  offline: boolean;
  settings: PhotosSettings | null;
  loading: boolean;
  reload: () => Promise<void>;
  setSettings: (settings: PhotosSettings) => void;
  setPack: (pack: PackInfo) => void;
}

const POLL_MS = 2000;

export function usePhotosData(): PhotosData {
  const [packs, setPacks] = useState<PackInfo[]>([]);
  const [offline, setOffline] = useState(false);
  const [settings, setSettings] = useState<PhotosSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);

  const apply = useCallback(([s, p]: PromiseSettledResult<unknown>[]) => {
    if (!alive.current) return;
    if (s?.status === "fulfilled") setSettings(s.value as PhotosSettings);
    // A member gets 403 for the packs: the page then only shows what is built in.
    if (p?.status === "fulfilled") {
      const list = p.value as PackList;
      setPacks(list.packs);
      setOffline(list.offlineDir || list.mirror);
    }
    setLoading(false);
  }, []);
  const reload = useCallback(() => Promise.allSettled([fetchPhotosSettings(), fetchPacks()]).then(apply), [apply]);

  useEffect(() => {
    alive.current = true;
    void Promise.allSettled([fetchPhotosSettings(), fetchPacks()]).then(apply);
    return () => {
      alive.current = false;
    };
  }, [apply]);

  const installing = packs.some((p) => p.state === "installing");
  useEffect(() => {
    if (!installing) return;
    // Only while the tab is in view: a hidden tab does not ask the server how far a download or a scan is.
    const timer = setInterval(() => { if (!document.hidden) void reload(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [installing, reload]);

  const setPack = useCallback((pack: PackInfo) => setPacks((list) => list.map((p) => (p.name === pack.name ? pack : p))), []);
  return { packs, offline, settings, loading, reload, setSettings, setPack };
}
