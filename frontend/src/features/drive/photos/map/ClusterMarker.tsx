/**
 * @file ClusterMarker.tsx
 * @description The round photo marker of a map cell: the cover's `s` thumbnail with its ThumbHash placeholder inside a paper ring, a dark count badge, and a coral outline while its cell is the one shown in the sheet. It is a real button named by its place and count.
 * Used by: MapCanvas (rendered into each Leaflet marker element).
 */
import { MapPin } from "@/items/icons/lucide";
import { Thumb } from "@/items/children/Thumb";
import { hasThumb } from "@/items/children/thumbSizes";
import type { Item } from "@/items/types";
import { clusterLabel, markerSize } from "./mapModel";

export function ClusterMarker({ cover, count, place, current, onClick }: { cover: Item; count: number; place?: string; current: boolean; onClick: () => void }) {
  const size = markerSize(count);
  return (
    <button
      type="button"
      data-testid="map-cluster"
      data-count={count}
      aria-label={clusterLabel(place, count)}
      aria-current={current ? "true" : undefined}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      style={{ width: size, height: size }}
      className={`relative cursor-pointer rounded-full border-[3px] border-[var(--paper)] bg-[var(--paper)] p-0 shadow-[var(--shadow-float)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
        current ? "outline-[2.5px] outline-offset-1 outline-[var(--coral)]" : ""
      }`}
    >
      <span aria-hidden="true" className="relative block h-full w-full overflow-hidden rounded-full bg-[var(--paper-3)]">
        {hasThumb(cover) ? (
          <Thumb item={cover} size="s" />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-[var(--ink-3)]">
            <MapPin className="h-1/2 w-1/2" strokeWidth={1.6} />
          </span>
        )}
      </span>
      {count > 1 ? (
        <span
          aria-hidden="true"
          className="absolute -right-1.5 -top-1.5 min-w-[22px] rounded-full bg-[var(--ink)] px-1.5 py-px text-center text-[11.5px] font-semibold tabular-nums text-[var(--paper)]"
        >
          {count.toLocaleString()}
        </span>
      ) : null}
    </button>
  );
}
