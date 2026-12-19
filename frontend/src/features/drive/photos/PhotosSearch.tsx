/**
 * @file PhotosSearch.tsx
 * @description Photos' own search: a floating field under the docked bar (opened by the Search tool or ⌘F / Ctrl+F) that narrows the timeline to the photos whose words match as you type: place, camera, month, file name ("Portugal", "Sony", "June 2024"), and, with Compass, by what is in the picture ("beach", "cake"): those join the results, and the count then says "by picture". It asks exactly what the palette's Photos scope asks (items/photoQuery.ts): its By picture switch turns the picture matches off (`pic=0`), and a person from the palette (`person=`) shows as a removable chip. The timeline keeps its grid, scrubber and selection; the field names how many were found and Esc or the cross leaves the search. The words live in the link (`?q=`), so back, reload and Quick Look return to the same results.
 * Used by: PhotosView.
 */
import { useEffect, useRef, useState } from "react";
import { fetchPerson } from "@/api/facesApi";
import { Images, Search, X } from "@/items/icons/lucide";
import type { PhotoQuery } from "@/items/photoQuery";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import type { SearchState } from "./usePhotosSearch";

interface Props {
  search: SearchState;
  /** The search the link holds (its person and By picture; the words are in `search`). */
  query: PhotoQuery;
  /** Compass finds photos by picture in this workspace. */
  picturesOn: boolean;
  found: number | null;
  busy: boolean;
  byPicture?: number;
}

/** A person's name for the chip; "Person" until it is read. */
function usePersonName(person: string | null): string {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const [name, setName] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    if (!person || !workspace) return undefined;
    let stale = false;
    fetchPerson(workspace, person).then(
      (detail) => !stale && setName({ id: person, name: detail.person.name || "Person" }),
      () => undefined,
    );
    return () => {
      stale = true;
    };
  }, [person, workspace]);
  return name?.id === person ? name.name : "Person";
}

const CHIP = "flex h-8 flex-none items-center gap-1 rounded-full px-2.5 text-[12.5px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]";

export function PhotosSearch({ search, query, picturesOn, found, busy, byPicture = 0 }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const pictures = picturesOn;
  const personName = usePersonName(query.person);
  useEffect(() => {
    if (search.open) input.current?.focus({ preventScroll: true });
  }, [search.open]);
  if (!search.open) return null;
  const words = search.text.trim() !== "";
  return (
    <div
      role="search"
      data-testid="photos-search"
      className="float-bar absolute left-1/2 top-[calc(var(--stage-top)+12px)] z-20 flex h-11 w-[min(560px,calc(100%-24px))] -translate-x-1/2 items-center gap-2 rounded-full pl-4 pr-1.5"
    >
      <Search className="h-4 w-4 flex-none text-[var(--ink-2)]" aria-hidden="true" />
      <input
        ref={input}
        data-testid="photos-search-input"
        type="search"
        enterKeyHint="search"
        aria-label="Search photos"
        placeholder={pictures ? "Search photos: place, month, what is in them" : "Search photos: place, camera, month"}
        value={search.text}
        onChange={(event) => search.setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            search.closeSearch();
          }
        }}
        className="min-w-0 flex-1 appearance-none border-0 bg-transparent text-[14px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-2)] [&::-webkit-search-cancel-button]:hidden"
      />
      {words && found !== null && !busy ? (
        <span data-testid="photos-search-count" className="flex flex-none items-center gap-1 text-[12.5px] text-[var(--ink-2)]" title={byPicture > 0 ? "Some were matched by what is in the picture" : undefined}>
          {found === 0 ? "None" : found.toLocaleString()}
          {byPicture > 0 && found !== 0 ? (
            <>
              <Images className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
              <span className="max-md:hidden">by picture</span>
            </>
          ) : null}
        </span>
      ) : null}
      {query.person ? (
        <span data-testid="photos-search-person" className={`${CHIP} bg-[var(--coral-soft)] text-[var(--coral-ink)]`}>
          {personName}
          <button type="button" aria-label={`Remove ${personName}`} onClick={() => search.change({ person: null })} className="flex h-5 w-5 items-center justify-center rounded-full outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </span>
      ) : null}
      {pictures ? (
        // The same switch as the palette's Photos scope: also find photos by what their picture shows.
        <button
          type="button"
          aria-pressed={query.byPicture}
          title="Also find photos by what their picture shows"
          onClick={() => search.change({ byPicture: !query.byPicture })}
          className={`${CHIP} pointer-coarse:h-11 ${query.byPicture ? "bg-[var(--coral-soft)] text-[var(--coral-ink)]" : "text-[var(--ink-2)] hover:bg-[var(--hover)]"}`}
        >
          <Images className="h-3.5 w-3.5" aria-hidden="true" />
          By picture
        </button>
      ) : null}
      <button
        type="button"
        aria-label="Close search"
        onClick={search.closeSearch}
        className="flex h-9 w-9 flex-none items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
