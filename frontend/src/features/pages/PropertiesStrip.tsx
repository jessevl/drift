/**
 * @file PropertiesStrip.tsx
 * @description The quiet line of properties under a page's title: tags (with the tag picker behind "+ Tag"), the owner, who edited last and when, the folder it sits in, the subpage count, and the "Saved to history" caption. A page folder's "Convert back to page" action sits at its end.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageHero.tsx (the metadata line)
 *
 * Used by: PageBody.
 */
import { useState } from "react";
import { Folder, MoreHorizontal, Plus, Tag, Undo2 } from "@/items/icons/lucide";
import { ItemName } from "@/items/ui/ItemName";
import { editedByLine, editorOf } from "@/items/ui/editedByLine";
import { TagBadge } from "@/items/ui/TagBadge";
import { anchorOf } from "@/items/ui/anchor";
import type { Item } from "@/items/types";
import { versionClock } from "@/items/versions/versionFormat";
import { selectPersonName, usePeopleStore } from "@/stores/peopleStore";
import { useItemMenuStore } from "@/stores/itemMenuStore";

interface PropertiesStripProps {
  item: Item;
  /** The folder the page sits in, when it is not the workspace root. */
  location: Pick<Item, "name" | "type"> | null;
  subpageCount: number;
  /** Shown for a page folder: turns it back into a plain page. */
  onConvertBack: (() => void) | null;
  /** When the editor last saved a version to history, if it just did. */
  savedToHistory: string | null;
}

export function PropertiesStrip({
  item,
  location,
  subpageCount,
  onConvertBack,
  savedToHistory,
}: PropertiesStripProps) {
  const owner = usePeopleStore(selectPersonName(item.createdBy));
  const editor = usePeopleStore(selectPersonName(editorOf(item)));
  const tags = item.tags ?? [];
  const edited = editedByLine(editor, item.updated);
  // On a phone the strip is one line (tags and a "…"), so the text starts in the upper half of the screen; the "…" opens the rest.
  const [expanded, setExpanded] = useState(false);
  return (
    <div
      data-testid="page-properties"
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-[var(--line)] pb-3 text-[13px] text-[var(--ink-2)]"
    >
      <span className="inline-flex items-center gap-1.5">
        <Tag className="h-3.5 w-3.5" aria-hidden="true" />
        {tags.map((tag) => (
          <TagBadge key={tag} tag={tag} />
        ))}
        <button
          type="button"
          onClick={(event) =>
            useItemMenuStore
              .getState()
              .open("tag", [item], anchorOf(event.currentTarget))
          }
          className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[var(--ink-2)] max-md:min-h-11 max-md:px-3 outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          {tags.length === 0 ? "Add tags" : "Tag"}
        </button>
      </span>
      <button
        type="button"
        aria-label={expanded ? "Hide page details" : "Show page details"}
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:hidden"
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </button>
      <div
        data-testid="page-details"
        className={
          expanded
            ? "flex basis-full flex-wrap items-center gap-x-4 gap-y-1.5 md:contents"
            : "hidden md:contents"
        }
      >
        {item.createdBy && owner !== "Someone" ? (
          <span data-testid="page-owner">
            Owner <b className="font-semibold text-[var(--ink)]">{owner}</b>
          </span>
        ) : null}
        <span data-testid="page-meta-time">Edited {edited}</span>
        {location ? (
          <span className="inline-flex items-center gap-1.5">
            <Folder className="h-3.5 w-3.5" aria-hidden="true" />
            <ItemName name={location.name} type={location.type} />
          </span>
        ) : null}
        {subpageCount > 0 ? (
          <span>
            {subpageCount === 1 ? "1 subpage" : `${subpageCount} subpages`}
          </span>
        ) : null}
        {savedToHistory ? (
          <span data-testid="page-history-caption">
            Saved to history {versionClock(savedToHistory)}
          </span>
        ) : null}
        {onConvertBack ? (
          <button
            type="button"
            onClick={onConvertBack}
            className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
            Convert back to page
          </button>
        ) : null}
      </div>
    </div>
  );
}
