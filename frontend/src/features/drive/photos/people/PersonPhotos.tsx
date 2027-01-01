/**
 * @file PersonPhotos.tsx
 * @description One person's photos, newest first, grouped by month under quiet headings, as square tiles that open Quick Look over the loaded photos. Only the lines in view (plus a few) are in the DOM, so a person with thousands of photos scrolls like one with twenty. Pages of `GET /api/media?person=` load well before the end of the list comes into view. In "pick" mode a click hands the photo to the caller instead (Change cover).
 * Used by: PersonPage (keyed by the person).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { fetchMedia } from "@/api/mediaApi";
import { Thumb } from "@/items/children/Thumb";
import { thumbSizeForWidth } from "@/items/children/thumbSizes";
import { useVirtualRows, type ScrollApi } from "@/items/children/useVirtualRows";
import type { Item } from "@/items/types";
import { useQuickLookStore } from "@/stores/quickLookStore";
import { askForPhotos, useWithoutTrashed } from "@/stores/trashedHereStore";
import { groupByMonth, HEADING_HEIGHT, personLines, TILE_GAP, tileColumns } from "./peopleModel";

interface PersonPhotosProps {
  workspace: string;
  person: string;
  /** What scrolls the list. */
  scrollRef: RefObject<HTMLElement | null>;
  /** Set while the user picks the photo whose face becomes the cover. */
  onPick?: (item: Item) => void;
}

export function PersonPhotos({ workspace, person, scrollRef, onPick }: PersonPhotosProps) {
  const [loaded, setLoaded] = useState<Item[]>([]);
  const items = useWithoutTrashed(loaded);
  const [cursor, setCursor] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  const loading = useRef(false);

  const load = useCallback(
    (from: string | null): Promise<void> => {
      if (loading.current) return Promise.resolve();
      loading.current = true;
      return askForPhotos(() => fetchMedia({ workspace, filter: "all", person, ...(from ? { cursor: from } : {}) }))
        .then(
          (page) => {
            setLoaded((current) => (from ? [...current, ...page.items] : page.items));
            setCursor(page.nextCursor);
            setDone(page.nextCursor === null);
            setFailed(false);
          },
          () => setFailed(true),
        )
        .finally(() => {
          loading.current = false;
        });
    },
    [workspace, person],
  );

  // The parent keys this list by person, so a new person starts empty.
  useEffect(() => {
    void load(null);
  }, [load]);

  // ---- where the list is ------------------------------------------------------------------------------------------
  const listRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ width: 0, top: 0 });
  useEffect(() => {
    const list = listRef.current;
    const scroller = scrollRef.current;
    if (!list || !scroller) return;
    const measure = () => {
      const box = list.getBoundingClientRect();
      const width = Math.floor(box.width);
      const top = Math.round(box.top - scroller.getBoundingClientRect().top + scroller.scrollTop);
      setPlace((now) => (now.width === width && now.top === top ? now : { width, top }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    // What is above the list moves it ("Often with", the note while choosing a cover).
    if (list.parentElement) observer.observe(list.parentElement);
    return () => observer.disconnect();
  }, [scrollRef]);

  const { columns, side } = tileColumns(place.width);
  const groups = useMemo(() => groupByMonth(items), [items]);
  const lines = useMemo(() => (place.width > 0 ? personLines(groups, columns) : []), [groups, columns, place.width]);
  const size = useCallback((index: number) => (lines[index]?.kind === "heading" ? HEADING_HEIGHT : side + TILE_GAP), [lines, side]);
  const api = useRef<ScrollApi | null>(null);
  const more = useCallback(() => {
    if (cursor && !failed) void load(cursor);
  }, [cursor, failed, load]);
  const { rows, total } = useVirtualRows({ count: lines.length, size, scrollRef, columns: 2, api, scrollMargin: place.top, onNearEnd: more });

  const open = (item: Item) => (onPick ? onPick(item) : useQuickLookStore.getState().openFor(items, item.id));

  return (
    <div data-testid="person-photos">
      <div ref={listRef} className="relative" style={{ height: total }}>
        {rows.map((row) => {
          const line = lines[row.index];
          if (!line) return null;
          const at = { transform: `translateY(${row.start}px)` };
          if (line.kind === "heading")
            return (
              <h3 key={line.month} style={{ ...at, height: HEADING_HEIGHT }} className="absolute left-0 top-0 m-0 flex w-full items-end pb-2 text-[13px] font-semibold text-[var(--ink)]">
                {line.label}
              </h3>
            );
          return (
            <ul key={line.items[0]?.id} aria-label={line.label} style={{ ...at, gap: TILE_GAP }} className="absolute left-0 top-0 m-0 flex w-full list-none p-0">
              {line.items.map((item) => (
                <li key={item.id} style={{ width: side, height: side }} className="flex-shrink-0">
                  <button
                    type="button"
                    aria-label={onPick ? `Use a face from ${item.name}` : item.name}
                    onClick={() => open(item)}
                    className="relative block h-full w-full overflow-hidden rounded-[6px] border-0 bg-[var(--paper-3)] p-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
                  >
                    <Thumb item={item} size={thumbSizeForWidth(side)} />
                  </button>
                </li>
              ))}
            </ul>
          );
        })}
      </div>
      {failed ? (
        <p role="alert" className="py-3 text-center text-[13px] text-[var(--ink-2)]">
          Some photos did not load.{" "}
          <button type="button" onClick={() => void load(cursor)} className="border-0 bg-transparent p-0 font-medium text-[var(--coral-ink)] underline">
            Retry
          </button>
        </p>
      ) : null}
      {done && items.length === 0 ? <p className="text-[13px] text-[var(--ink-2)]">No photos of this person yet.</p> : null}
    </div>
  );
}
