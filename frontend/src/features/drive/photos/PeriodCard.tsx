/**
 * @file PeriodCard.tsx
 * @description A card of the Months and Years zoom levels: the period's cover photo in a rounded 4:3 window, the label ("October 2026", "2026"), the photo count and (Months) the cities photographed that month, on a dark chip. Choosing it zooms in to that period.
 *
 * Used by: PhotosView.
 */
import { memo } from "react";
import { Thumb } from "@/items/children/Thumb";
import { hasThumb, thumbSizeForWidth } from "@/items/children/thumbSizes";
import type { Card } from "./rowsModel";

interface PeriodCardProps {
  card: Card;
  width: number;
  height: number;
  onChoose: (card: Card) => void;
  /** The cities of the month ("Lisbon, Porto"), or "". */
  subtitle?: string;
}

export const PeriodCard = memo(function PeriodCard({
  card,
  width,
  height,
  onChoose,
  subtitle = "",
}: PeriodCardProps) {
  const noun = card.count === 1 ? "photo" : "photos";
  return (
    <button
      type="button"
      role="gridcell"
      data-testid="period-card"
      data-period={card.period}
      aria-label={`${card.label}, ${card.count} ${noun}${subtitle ? `, ${subtitle}` : ""}`}
      onClick={() => onChoose(card)}
      style={{ width, height }}
      className="relative flex-shrink-0 overflow-hidden rounded-[var(--radius-list)] border-0 bg-[var(--paper-3)] p-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
    >
      {card.cover && hasThumb(card.cover) ? (
        <Thumb item={card.cover} size={thumbSizeForWidth(width)} />
      ) : null}
      {/* A fade from the foot of the picture, not a plate over it: the picture stays the card. */}
      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/35 to-transparent px-3 pb-3 pt-10 text-white">
        <span className="block truncate text-[14.5px] font-semibold">
          {card.label}
        </span>
        <span className="block text-[12px] text-white/80">
          {card.count.toLocaleString()} {noun}
        </span>
        {subtitle ? (
          <span
            data-testid="card-places"
            className="block truncate text-[12px] text-white/80"
          >
            {subtitle}
          </span>
        ) : null}
      </span>
    </button>
  );
});
