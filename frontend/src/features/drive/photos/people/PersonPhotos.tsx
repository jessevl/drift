/**
 * @file PersonPhotos.tsx
 * @description One person's photos, newest first, grouped by month under quiet headings, as square tiles that open Quick Look over the loaded photos. Pages of `GET /api/media?person=` load as the end of the list scrolls into view. In "pick" mode a click hands the photo to the caller instead (Change cover).
 * Used by: PersonPage (keyed by the person).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchMedia } from "@/api/mediaApi";
import { Thumb } from "@/items/children/Thumb";
import type { Item } from "@/items/types";
import { useQuickLookStore } from "@/stores/quickLookStore";
import { groupByMonth } from "./peopleModel";

interface PersonPhotosProps {
  workspace: string;
  person: string;
  /** Set while the user picks the photo whose face becomes the cover. */
  onPick?: (item: Item) => void;
  onCount?: (loaded: number) => void;
}

export function PersonPhotos({ workspace, person, onPick, onCount }: PersonPhotosProps) {
  const [items, setItems] = useState<Item[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  const loading = useRef(false);
  const end = useRef<HTMLDivElement>(null);

  const load = useCallback(
    (from: string | null): Promise<void> => {
      if (loading.current) return Promise.resolve();
      loading.current = true;
      return fetchMedia({ workspace, filter: "all", person, ...(from ? { cursor: from } : {}) })
        .then(
          (page) => {
            setItems((current) => (from ? [...current, ...page.items] : page.items));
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

  useEffect(() => onCount?.(items.length), [items.length, onCount]);

  useEffect(() => {
    const target = end.current;
    if (!target || done || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && cursor) void load(cursor);
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [cursor, done, load]);

  const groups = useMemo(() => groupByMonth(items), [items]);
  const open = (item: Item) => (onPick ? onPick(item) : useQuickLookStore.getState().openFor(items, item.id));

  return (
    <div className="flex flex-col gap-5" data-testid="person-photos">
      {groups.map((group) => (
        <section key={group.month} aria-label={group.label} className="flex flex-col gap-2">
          <h3 className="m-0 text-[13px] font-semibold text-[var(--ink)]">{group.label}</h3>
          <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1 p-0">
            {group.items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  aria-label={onPick ? `Use a face from ${item.name}` : item.name}
                  onClick={() => open(item)}
                  className="relative block aspect-square w-full overflow-hidden rounded-[6px] border-0 bg-[var(--paper-3)] p-0 outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                >
                  <Thumb item={item} size="s" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {failed ? (
        <p role="alert" className="py-3 text-center text-[13px] text-[var(--ink-2)]">
          Some photos did not load.{" "}
          <button type="button" onClick={() => void load(cursor)} className="border-0 bg-transparent p-0 font-medium text-[var(--coral-ink)] underline">
            Retry
          </button>
        </p>
      ) : null}
      {!done ? <div ref={end} className="h-8" aria-hidden="true" /> : null}
      {done && items.length === 0 ? <p className="text-[13px] text-[var(--ink-2)]">No photos of this person yet.</p> : null}
    </div>
  );
}
