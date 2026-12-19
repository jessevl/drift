/**
 * @file useUnnamedFaces.ts
 * @description The faces nobody has named yet, for the "Not yet named" section: the first page and its total, further pages on demand (keyset cursors), a refresh that re-reads as many faces as are loaded (after the learning job ran), and removing a face once it was answered.
 * Used by: PeopleView (UnnamedFaces).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchUnassignedFaces, type Face } from "@/api/facesApi";

export const UNNAMED_PAGE = 60;
/** The server's page cap; a refresh never asks for more. */
const MAX_PAGE = 200;

export interface UnnamedFacesState {
  faces: Face[];
  /** Faces without a person, once the first page arrived. */
  total: number | null;
  hasMore: boolean;
  failed: boolean;
  loadMore: () => Promise<void>;
  refresh: () => Promise<void>;
  /** Takes an answered face off the list at once. */
  remove: (id: string) => void;
}

export function useUnnamedFaces(workspace: string | null, enabled: boolean): UnnamedFacesState {
  const [faces, setFaces] = useState<Face[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [next, setNext] = useState("");
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const generation = useRef(0);
  const count = useRef(0);
  useEffect(() => {
    count.current = faces.length;
  }, [faces.length]);

  const refresh = useCallback(async () => {
    if (!workspace || !enabled) return;
    const mine = ++generation.current;
    try {
      const page = await fetchUnassignedFaces(workspace, { limit: Math.min(Math.max(count.current, UNNAMED_PAGE), MAX_PAGE) });
      if (mine !== generation.current) return;
      setFaces(page.faces);
      setNext(page.next);
      setTotal(page.total ?? page.faces.length);
      setFailed(false);
    } catch {
      if (mine === generation.current) setFailed(true);
    }
  }, [workspace, enabled]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const loadMore = useCallback(async () => {
    if (!workspace || !next || busy.current) return;
    busy.current = true;
    const mine = generation.current;
    try {
      const page = await fetchUnassignedFaces(workspace, { after: next, limit: UNNAMED_PAGE });
      if (mine !== generation.current) return;
      setFaces((current) => {
        const seen = new Set(current.map((f) => f.id));
        return [...current, ...page.faces.filter((f) => !seen.has(f.id))];
      });
      setNext(page.next);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
    }
  }, [workspace, next]);

  const remove = useCallback((id: string) => {
    setFaces((current) => current.filter((f) => f.id !== id));
    setTotal((n) => (n === null ? n : Math.max(0, n - 1)));
  }, []);

  return { faces, total, hasMore: next !== "", failed, loadMore, refresh, remove };
}
