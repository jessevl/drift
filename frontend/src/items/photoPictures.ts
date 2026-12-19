/**
 * @file photoPictures.ts
 * @description One search by picture per typed text, shared by Photos' own search, the palette's Photos scope and its All list ("By picture", the first few): Compass is asked once per workspace and text for a minute, so the three never ask twice and the server remembers one answer for the listings' `pic=` (two asks with different limits would leave it a different list). `usePictureHits` asks it 300 ms after the last keystroke.
 * Used by: the Photos view, the palette (useAiSearch, usePhotoSearch).
 */
import { useEffect, useState } from 'react';
import { searchByMeaning, type MeaningHit } from '@/api/compassApi';

/** As many as the server remembers for the listings' `pic=`. */
const PICTURE_LIMIT = 200;
/** The pause after the last keystroke before Compass is asked. */
const PICTURE_DEBOUNCE_MS = 300;
const KEEP_MS = 60_000;
const MAX_KEPT = 24;

const NONE: readonly string[] = [];

const asked = new Map<string, { at: number; hits: Promise<MeaningHit[]> }>();

/** The photos whose picture shows the text, best first; a failure is no photos (and is not kept). */
export function findPictures(workspace: string, text: string, now: number = Date.now()): Promise<MeaningHit[]> {
  const key = `${workspace}\u0000${text.trim().toLowerCase()}`;
  const kept = asked.get(key);
  if (kept && now - kept.at < KEEP_MS) return kept.hits;
  const hits = searchByMeaning(workspace, text.trim(), 'pictures', PICTURE_LIMIT).catch(() => {
    asked.delete(key);
    return [];
  });
  asked.set(key, { at: now, hits });
  if (asked.size > MAX_KEPT) {
    const oldest = asked.keys().next().value;
    if (oldest !== undefined) asked.delete(oldest);
  }
  return hits;
}

/**
 * The ids of the photos whose picture shows `words`, best first (`[]` for no words or no Compass). Null while the answer
 * for these words is not in yet.
 */
export function usePictureHits(workspace: string | null, words: string, on: boolean): readonly string[] | null {
  const text = words.trim();
  const active = on && workspace !== null && text !== '';
  const key = `${workspace ?? ''}\u0000${text}`;
  const [found, setFound] = useState<{ key: string; ids: readonly string[] } | null>(null);
  useEffect(() => {
    if (!active || workspace === null) return undefined;
    let stale = false;
    const timer = setTimeout(() => {
      void findPictures(workspace, text).then((hits) => !stale && setFound({ key, ids: hits.map((hit) => hit.id) }));
    }, PICTURE_DEBOUNCE_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [active, workspace, text, key]);
  if (!active) return NONE;
  return found?.key === key ? found.ids : null;
}
