/**
 * @file FavoriteHeart.tsx
 * @description The favorite heart on a photo tile: white at the lower left, shown on hover and always while the photo is a favorite. Favoriting pops the heart and sends a small dotted burst around it; unfavoriting just fades. With reduced motion there is no pop and no burst.
 *
 * Used by: PhotoTile.
 */
import { useEffect, useRef, useState } from "react";
import { Heart } from "@/items/icons/lucide";
import type { Item } from "@/items/types";

/** How long the burst stays mounted: its animation (600 ms) plus a little. */
const BURST_MS = 650;

function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

interface FavoriteHeartProps {
  item: Item;
  starred: boolean;
  onToggle: (item: Item) => void;
}

export function FavoriteHeart({ item, starred, onToggle }: FavoriteHeartProps) {
  const [bursting, setBursting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={starred ? "Remove from favorites" : "Add to favorites"}
      aria-pressed={starred}
      onClick={(event) => {
        event.stopPropagation();
        // Only switching a favorite on celebrates, and only when motion is welcome.
        if (!starred && !reducedMotion()) {
          setBursting(true);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setBursting(false), BURST_MS);
        }
        onToggle(item);
      }}
      // On a phone the hit area is 44 px, and a heart that is not shown does not take taps (the tile opens there; Quick Look has its own heart).
      className={`absolute bottom-1.5 left-1.5 flex h-7 w-7 max-md:bottom-0 max-md:left-0 max-md:h-11 max-md:w-11 ${starred ? '' : 'max-md:pointer-events-none'} items-center justify-center rounded-full bg-[radial-gradient(circle,rgb(0_0_0/0.3),transparent_68%)] p-0 text-white outline-none transition-opacity motion-reduce:transition-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
        starred || bursting ? "opacity-100" : "opacity-0 group-hover:opacity-100"
      }`}
    >
      {bursting ? <span aria-hidden="true" data-testid="heart-burst" className="motion-burst" /> : null}
      <Heart
        className={`h-4 w-4 [filter:drop-shadow(0_0_1px_rgb(0_0_0/0.6))_drop-shadow(0_1px_2px_rgb(0_0_0/0.5))] ${bursting ? "motion-heart-pop" : ""}`}
        strokeWidth={starred ? 0 : 2}
        fill={starred ? "currentColor" : "none"}
        aria-hidden="true"
      />
    </button>
  );
}
