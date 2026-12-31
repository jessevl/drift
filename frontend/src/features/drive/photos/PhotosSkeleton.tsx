/**
 * @file PhotosSkeleton.tsx
 * @description The first-load placeholder of Photos: grey blocks at the justified geometry (the same row layout as the real photos, from a fixed mix of aspect ratios), pulsing only when motion is allowed.
 * Used by: PhotosView.
 */
import { useMemo } from "react";
import { layoutRows } from "./justify";
import { DAYS_TARGET_HEIGHT, TILE_GAP } from "./rowsModel";

/** A plausible mix: landscape, portrait, square-ish, wide. */
const ASPECTS = [
  1.5, 0.75, 1.33, 1.5, 0.66, 1.78, 1, 1.5, 0.75, 1.33, 1.5, 1.78, 0.75, 1.5,
];

export function PhotosSkeleton({ width }: { width: number }) {
  const rows = useMemo(() => {
    const items = Array.from({ length: 36 }, (_, i) => ({
      aspect: ASPECTS[i % ASPECTS.length] ?? 1.5,
      id: i,
    }));
    return layoutRows(items, width || 900, {
      targetHeight: DAYS_TARGET_HEIGHT,
      gap: TILE_GAP,
    }).slice(0, 4);
  }, [width]);
  return (
    <div
      role="status"
      aria-label="Loading photos"
      data-testid="photos-skeleton"
      className="flex flex-col"
      style={{ gap: TILE_GAP }}
    >
      {rows.map((row) => (
        <div
          key={row.items[0]?.id}
          className="flex"
          style={{ gap: TILE_GAP, height: row.height }}
        >
          {row.widths.map((w, i) => (
            <div
              key={row.items[i]?.id}
              style={{ width: w }}
              className="rounded-[var(--tile-radius,6px)] bg-[var(--paper-3)] motion-safe:animate-pulse"
            />
          ))}
        </div>
      ))}
    </div>
  );
}
