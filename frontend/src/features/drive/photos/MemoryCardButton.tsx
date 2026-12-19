/**
 * @file MemoryCardButton.tsx
 * @description One Memories card in the carousel: the cover photo behind (its blurred ThumbHash paints first, so the card is coloured before the image loads), a dark gradient over its lower half, and the title and a smaller line under it at the bottom left ("One year ago" over "12 October 2025 · 42 photos"). On hover the card lifts and grows a little on the shared spring; with reduced motion it stays still. A real button whose label is the text it shows ("Lisbon, May 2026 Trip · 214 photos"), so the name always contains what is visible.
 *
 * Used by: MemoriesRow, MemoriesPage.
 */
import type { MemoryCard } from "@/api/memoriesApi";
import { Thumb } from "@/items/children/Thumb";
import { hasThumb } from "@/items/children/thumbSizes";
import { memoryCardText } from "./memoryText";

export function MemoryCardButton({
  memory,
  onOpen,
}: {
  memory: MemoryCard;
  onOpen: (memory: MemoryCard) => void;
}) {
  const cover = memory.cover;
  const text = memoryCardText(memory, new Date());
  return (
    <button
      type="button"
      onClick={() => onOpen(memory)}
      aria-label={`${text.title} ${text.subtitle}`}
      data-testid="memory-card"
      data-kind={memory.kind}
      className="relative block h-[140px] w-full cursor-pointer overflow-hidden rounded-[var(--radius-track)] border-0 bg-[var(--paper-3)] p-0 text-left outline-none transition-transform duration-[var(--dur-gentle)] ease-[var(--spring)] hover:-translate-y-[3px] hover:scale-[1.02] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] motion-reduce:transition-none motion-reduce:hover:transform-none"
    >
      {cover && hasThumb(cover) ? <Thumb item={cover} size="m" /> : null}
      <span aria-hidden="true" className="absolute inset-0 bg-[linear-gradient(to_bottom,transparent_20%,rgb(0_0_0/0.45)_62%,rgb(0_0_0/0.78))]" />
      <span aria-hidden="true" className="absolute inset-x-3 bottom-2.5 text-white [text-shadow:0_1px_3px_rgb(0_0_0/0.6)]">
        <span className="block truncate text-[15px] font-semibold">{text.title}</span>{" "}
        <span className="block truncate text-xs opacity-90">{text.subtitle}</span>
      </span>
    </button>
  );
}
