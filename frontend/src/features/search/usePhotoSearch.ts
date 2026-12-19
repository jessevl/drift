/**
 * @file usePhotoSearch.ts
 * @description The palette's Photos scope asks exactly what Photos' own search asks (the query, its server parameters and the order come from items/photoQuery.ts, the picture search from items/photoPictures.ts): the photos and videos whose words match under the chosen filters, 120 ms after the last keystroke, and, with By picture on and three letters typed, the photos whose picture shows the words (after the shared picture search answers, never holding up the word matches) under the same filters (`pic=only`). A filter alone lists the newest photos it keeps. Late answers for older text are dropped; a failure is simply no results.
 * Used by: the command palette.
 */
import { useEffect, useMemo, useState } from 'react';
import { fetchMedia } from '@/api/mediaApi';
import { usePictureHits } from '@/items/photoPictures';
import { mediaSearchOf, orderPhotoMatches, photoFiltersActive, pictureWords, type PhotoQuery } from '@/items/photoQuery';
import type { Item } from '@/items/types';
import { useAiFeature } from '@/stores/compassStore';

const WORDS_DEBOUNCE_MS = 120;
/** As many picture matches as the server remembers. */
const PICTURE_ROWS = 200;
const NONE: readonly Item[] = [];

export interface PhotoSearch {
  words: readonly Item[];
  pictures: readonly Item[];
  /** The word matches for the current text and filters are not in yet. */
  loading: boolean;
}

export function usePhotoSearch(workspace: string | null, query: PhotoQuery, limit: number, enabled: boolean): PhotoSearch {
  const picturesOn = useAiFeature('pictures');
  const text = query.text.trim();
  const active = enabled && workspace !== null && (text.length >= 2 || photoFiltersActive(query));
  const ranked = usePictureHits(workspace, active ? pictureWords(query) : '', picturesOn);
  const wordsSearch = useMemo(() => mediaSearchOf(query, 'none'), [query]);
  const key = `${workspace ?? ''}\u0000${JSON.stringify(wordsSearch)}\u0000${limit}`;
  const [words, setWords] = useState<{ key: string; items: readonly Item[] } | null>(null);
  const [pictures, setPictures] = useState<{ key: string; items: readonly Item[] } | null>(null);

  useEffect(() => {
    if (!active || workspace === null) return undefined;
    let stale = false;
    const timer = setTimeout(() => {
      fetchMedia({ workspace, limit, ...wordsSearch }).then(
        (page) => !stale && setWords({ key, items: page.items }),
        () => !stale && setWords({ key, items: NONE }),
      );
    }, WORDS_DEBOUNCE_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [active, key, workspace, wordsSearch, limit]);

  // Once the picture search answered with photos, the server lists those that pass the same filters.
  const found = ranked !== null && ranked.length > 0;
  useEffect(() => {
    if (!active || !found || workspace === null) return undefined;
    let stale = false;
    fetchMedia({ workspace, limit: PICTURE_ROWS, ...mediaSearchOf(query, 'only') }).then(
      (page) => !stale && setPictures({ key, items: page.items }),
      () => !stale && setPictures({ key, items: NONE }),
    );
    return () => {
      stale = true;
    };
  }, [active, found, key, workspace, query]);

  const shownWords = active && words?.key === key ? words.items : NONE;
  const shownPictures = active && found && pictures?.key === key ? pictures.items : NONE;
  const ordered = useMemo(() => orderPhotoMatches(shownWords, shownPictures, ranked ?? []), [shownWords, shownPictures, ranked]);
  return { words: ordered.words, pictures: ordered.pictures, loading: active && words?.key !== key };
}
