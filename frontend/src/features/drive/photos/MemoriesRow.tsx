/**
 * @file MemoriesRow.tsx
 * @description The Memories carousel at the top of Photos: a heading with a caption saying where the memories are made ("Made on your server, never sent anywhere") and "See all", and a horizontally scrolling row of story cards that snap into place. With no memories it renders nothing at all, so a workspace without enough photos or places sees no placeholder.
 *
 * Used by: PhotosView.
 */
import type { MemoryCard } from "@/api/memoriesApi";
import { MemoryCardButton } from "./MemoryCardButton";

interface MemoriesRowProps {
  memories: readonly MemoryCard[];
  onOpen: (memory: MemoryCard) => void;
  /** Without it, "See all" is not drawn. */
  onSeeAll?: () => void;
}

export function MemoriesRow({
  memories,
  onOpen,
  onSeeAll,
}: MemoriesRowProps) {
  if (memories.length === 0) return null;
  return (
    <section
      aria-labelledby="photos-memories"
      className="flex flex-col gap-2.5"
      data-testid="memories-row"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h2
          id="photos-memories"
          className="m-0 text-lg font-semibold text-[var(--ink)]"
        >
          Memories
        </h2>
        <span className="text-[12.5px] text-[var(--ink-2)] max-md:hidden">
          Made on your server, never sent anywhere
        </span>
        {onSeeAll ? (
          <button
            type="button"
            onClick={onSeeAll}
            // A real 44 px target on touch, pulled back by negative margins so the heading keeps its height.
            className="relative ml-auto border-0 bg-transparent p-0 text-[13.5px] before:absolute before:-inset-x-2 before:-inset-y-3.5 before:content-[''] md:before:hidden pointer-coarse:-my-3 pointer-coarse:-mr-2 pointer-coarse:h-11 pointer-coarse:px-2 pointer-coarse:before:hidden font-medium text-[var(--coral-ink)] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          >
            See all
          </button>
        ) : null}
      </div>
      <ul
        data-testid="memories-carousel"
        className="-mx-1 -my-2 flex list-none snap-x snap-mandatory gap-3 overflow-x-auto px-1 py-2 max-md:-mx-4 max-md:scroll-px-3 max-md:px-3"
      >
        {memories.map((memory) => (
          <li key={memory.id} className="min-w-[220px] flex-1 basis-0 snap-start max-md:[&>button]:h-[104px]">
            <MemoryCardButton memory={memory} onOpen={onOpen} />
          </li>
        ))}
      </ul>
    </section>
  );
}
