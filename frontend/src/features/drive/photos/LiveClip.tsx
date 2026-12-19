/**
 * @file LiveClip.tsx
 * @description The muted clip that plays over a live photo's tile while the pointer rests on it (or a finger is held on it), found by `useLiveClipUrl`. It fades in once the first frame plays, so the still is never replaced by a black box, and it ends where the clip ends.
 * Used by: PhotoTile (never mounted with reduced motion, so nothing autoplays there).
 */
import { useState } from "react";
import type { Item } from "@/items/types";
import { useLiveClipUrl } from "@/items/live/useLiveClip";

export function LiveClip({ item, onEnded }: { item: Item; onEnded: () => void }) {
  const url = useLiveClipUrl(item);
  const [shown, setShown] = useState(false);
  if (!url) return null;
  return (
    <video
      src={url}
      muted
      playsInline
      autoPlay
      aria-hidden="true"
      tabIndex={-1}
      data-testid="live-clip"
      onPlaying={() => setShown(true)}
      onEnded={onEnded}
      onError={onEnded}
      className={`pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-150 motion-reduce:transition-none ${shown ? "opacity-100" : "opacity-0"}`}
    />
  );
}
