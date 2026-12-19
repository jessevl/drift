/**
 * @file usePhotosSearch.ts
 * @description The state behind Photos' search field: whether it is open, the text typed (the link, `?q=`, follows 70 ms after the last key so the grid is not rebuilt per letter), By picture and the person (`pic=0`, `person=`, at once), and ⌘F / Ctrl+F opening it.
 * Used by: PhotosView, PhotosSearch.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { photoQueryHref, type PhotoQuery } from "@/items/photoQuery";
import type { Zoom } from "@/lib/photosZoom";

/** The pause after the last keystroke before the grid follows. */
const TYPE_MS = 70;

export interface SearchState {
  open: boolean;
  /** What is typed now (the link follows after a short pause). */
  text: string;
  /** Words are typed that the grid has not followed yet: the grid dims at once as the first answer. */
  pending: boolean;
  setText: (text: string) => void;
  /** Turns By picture on or off, or drops the person (the link follows at once). */
  change: (patch: Partial<Pick<PhotoQuery, "byPicture" | "person">>) => void;
  openSearch: () => void;
  closeSearch: () => void;
}

/** The search's open state, the typed text and the link that follows it. `photoQuery` is the link's current search (items/photoQuery.ts, shared with the palette's Photos scope). */
export function usePhotosSearch(photoQuery: PhotoQuery, zoom: Zoom, enabled: boolean): SearchState {
  const query = photoQuery.text;
  const router = useRouter();
  const [wanted, setWanted] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const open = enabled && (wanted || query !== "" || photoQuery.person !== null);
  const text = typed ?? query;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const go = useCallback(
    (words: string, patch: Partial<PhotoQuery> = {}) => router.history.replace(photoQueryHref({ ...photoQuery, ...patch, text: words }, zoom)),
    [router, photoQuery, zoom],
  );
  const change = useCallback((patch: Partial<Pick<PhotoQuery, "byPicture" | "person">>) => go(typed ?? query, patch), [go, typed, query]);
  const setText = useCallback(
    (next: string) => {
      setTyped(next);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        go(next);
        setTyped(null);
      }, TYPE_MS);
    },
    [go],
  );
  const closeSearch = useCallback(() => {
    clearTimeout(timer.current);
    setTyped(null);
    setWanted(false);
    if (query !== "" || photoQuery.person !== null || !photoQuery.byPicture) go("", { person: null, byPicture: true });
  }, [go, query, photoQuery.person, photoQuery.byPicture]);
  const openSearch = useCallback(() => setWanted(true), []);

  useEffect(() => () => clearTimeout(timer.current), []);
  // ⌘F and Ctrl+F search the photos instead of the page.
  useEffect(() => {
    if (!enabled) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setWanted(true);
        document.querySelector<HTMLInputElement>('[data-testid="photos-search-input"]')?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [enabled]);
  return { open, text, pending: typed !== null && typed.trim() !== query, setText, change, openSearch, closeSearch };
}

