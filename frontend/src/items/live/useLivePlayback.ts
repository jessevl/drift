/**
 * @file useLivePlayback.ts
 * @description The playback state of a live photo in the full viewer (the clip is fetched only when it is about to play): whether its clip is playing, whether the sound is on (off by default), and the one play by itself as soon as the clip is found when the photo opens (never with reduced motion).
 * Used by: the full image viewer (the LIVE control in Quick Look and the file view).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePrefersReducedMotion } from '@frameer/hooks/useMobileDetection';
import type { Item } from '@/items/types';
import { useLiveClipUrl } from './useLiveClip';
import { useLiveFacts } from './useLiveFacts';

export interface LivePlayback {
  live: boolean;
  url: string | null;
  playing: boolean;
  setPlaying: (on: boolean) => void;
  muted: boolean;
  setMuted: (on: boolean) => void;
}

/** The playback state of a live photo; `enabled` is false where the clip never plays (the compact viewer). */
export function useLivePlayback(item: Item, enabled: boolean): LivePlayback {
  const facts = useLiveFacts(item, enabled);
  const live = facts.live;
  const reducedMotion = usePrefersReducedMotion();
  const [playing, setPlaying] = useState(false);
  // The clip is looked up and loaded only when it will play: at once for the play on open, else on the first press.
  const [wanted, setWanted] = useState(!reducedMotion);
  const url = useLiveClipUrl(item, live && (wanted || playing), facts.embedded);
  const [muted, setMuted] = useState(true);
  const autoPlayed = useRef(false);
  // Once per opening, as soon as the clip is found.
  useEffect(() => {
    if (!url || reducedMotion || autoPlayed.current) return;
    autoPlayed.current = true;
    setPlaying(true);
  }, [url, reducedMotion]);
  const play = useCallback((on: boolean) => {
    if (on) setWanted(true);
    setPlaying(on);
  }, []);
  return { live, url, playing, setPlaying: play, muted, setMuted };
}
