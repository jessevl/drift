/**
 * @file useMediaSummary.ts
 * @description The month summary behind the scrubber, the count line and the Years and Months cards: counts for every month at once, and covers fetched in batches for the months that are on screen (the server only picks a cover for the months asked for).
 * Used by: PhotosView.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchMediaSummary,
  type MediaSearch,
  type MediaMonth,
} from "@/api/mediaApi";
import type { Item } from "@/items/types";

export interface MediaSummaryState {
  months: MediaMonth[];
  total: number;
  /** Videos among the total, known for the unfiltered timeline and the Videos filter; null otherwise. */
  videos: number | null;
  /** Total size of the counted files; 0 when unknown (favorites, places). */
  bytes: number;
  /** Counts have arrived at least once. */
  ready: boolean;
  /** Asks the server for the covers of these months (months already asked for are skipped). */
  ensureCovers: (months: readonly string[]) => void;
  /** Reloads the counts, e.g. after photos were trashed. */
  refresh: () => void;
}

interface Counts {
  /** `workspace|filter` the counts belong to. */
  scope: string;
  months: { month: string; count: number }[];
  total: number;
  videos: number;
  bytes: number;
  covers: Record<string, Item>;
}

const NONE: Counts["months"] = [];

export function useMediaSummary(
  workspace: string | null,
  /** What narrows the timeline (items/photoQuery.ts builds it; memoized by the caller). */
  search: MediaSearch,
): MediaSummaryState {
  const [reload, setReload] = useState(0);
  const scope = `${workspace ?? ""}|${JSON.stringify(search)}`;
  const { filter } = search;
  const words = Boolean(search.q || search.person);
  const [counts, setCounts] = useState<Counts | null>(null);
  const asked = useRef(new Set<string>());
  const generation = useRef(0);

  useEffect(() => {
    if (!workspace) return;
    const mine = ++generation.current;
    asked.current = new Set();
    fetchMediaSummary(workspace, search, [])
      .then((summary) => {
        if (generation.current === mine) {
          setCounts((previous) => ({
            scope,
            months: summary.months.map((m) => ({
              month: m.month,
              count: m.count,
            })),
            total: summary.total,
            videos: summary.videos,
            bytes: summary.bytes,
            covers: previous?.scope === scope ? previous.covers : {},
          }));
        }
      })
      .catch(() => undefined); // The scrubber and cards stay empty; the timeline itself still works.
  }, [workspace, search, scope, reload]);

  // Counts of another filter are never shown; a refresh keeps the old counts on screen until the new ones arrive.
  const shown = counts && counts.scope === scope ? counts : null;

  const ensureCovers = useCallback(
    (months: readonly string[]) => {
      if (!workspace) return;
      const wanted = months.filter((m) => !asked.current.has(m));
      if (wanted.length === 0) return;
      const mine = generation.current;
      for (const m of wanted) asked.current.add(m);
      fetchMediaSummary(workspace, search, wanted)
        .then((summary) => {
          if (generation.current !== mine) return;
          const found: Record<string, Item> = {};
          for (const m of summary.months) if (m.cover) found[m.month] = m.cover;
          setCounts((c) =>
            c && c.scope === scope
              ? { ...c, covers: { ...c.covers, ...found } }
              : c,
          );
        })
        .catch(() => {
          for (const m of wanted) asked.current.delete(m);
        });
    },
    [workspace, search, scope],
  );

  const refresh = useCallback(() => setReload((n) => n + 1), []);
  const months = useMemo<MediaMonth[]>(
    () =>
      (shown?.months ?? NONE).map((m) => ({
        ...m,
        cover: shown?.covers[m.month] ?? null,
      })),
    [shown],
  );
  return {
    months,
    total: shown?.total ?? 0,
    videos:
      words
        ? null
        : filter === "videos"
        ? (shown?.total ?? null)
        : filter === "all" && shown
          ? shown.videos
          : null,
    bytes: shown?.bytes ?? 0,
    ready: shown !== null,
    ensureCovers,
    refresh,
  };
}
