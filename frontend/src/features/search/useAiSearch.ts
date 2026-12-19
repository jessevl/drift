/**
 * @file useAiSearch.ts
 * @description The palette's second, slower question: what Compass finds by meaning and by picture (the first few; the Photos scope lists them all), asked 300 ms after the last keystroke (after the exact search, which never waits for it), only for three letters or more and only when the features are on. Late answers for older text are dropped; a failure is simply no results.
 * Used by: the command palette.
 */
import { useEffect, useState } from 'react';
import { searchByMeaning, type MeaningHit } from '@/api/compassApi';
import { useAiFeature } from '@/stores/compassStore';
import { findPictures } from '@/items/photoPictures';

export const AI_SEARCH_DEBOUNCE_MS = 300;
const LIMIT = 8;
const NONE: readonly MeaningHit[] = [];

export interface AiSearch {
  meaning: readonly MeaningHit[];
  pictures: readonly MeaningHit[];
}

export function useAiSearch(workspace: string | null, query: string, enabled: boolean): AiSearch {
  const meaningOn = useAiFeature('meaning');
  const picturesOn = useAiFeature('pictures');
  const text = query.trim();
  const active = enabled && workspace !== null && text.length >= 3 && (meaningOn || picturesOn);
  const [found, setFound] = useState<{ key: string; meaning: readonly MeaningHit[]; pictures: readonly MeaningHit[] } | null>(null);
  const key = `${workspace ?? ''}\u0000${text}`;
  useEffect(() => {
    if (!active || workspace === null) return undefined;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      const meaning = meaningOn ? searchByMeaning(workspace, text, 'meaning', LIMIT, abort.signal).catch(() => NONE) : Promise.resolve(NONE);
      // Shared with the Photos scope, which lists all of them: the All list shows the first few.
      const pictures = picturesOn ? findPictures(workspace, text).then((hits) => hits.slice(0, LIMIT)) : Promise.resolve(NONE);
      void Promise.all([meaning, pictures]).then(([byMeaning, byPicture]) => {
        if (!abort.signal.aborted) setFound({ key, meaning: byMeaning, pictures: byPicture });
      });
    }, AI_SEARCH_DEBOUNCE_MS);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [active, workspace, text, key, meaningOn, picturesOn]);
  if (!active || found?.key !== key) return { meaning: NONE, pictures: NONE };
  return { meaning: found.meaning, pictures: found.pictures };
}
