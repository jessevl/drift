/**
 * @file usePlaceLabels.ts
 * @description Loads the place names behind the day headers (Days zoom) and the month cards (Months zoom): one request per month of loaded photos, each month asked for once, and a label function the rows read. Failures leave the labels out; places are a bonus.
 * Used by: PhotosView.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { fetchMediaPlaces, type PlaceGroups } from "@/api/placesApi";
import { dayPlaceLabel, monthPlaceLabel } from "./placeLabels";

export interface PlaceLabels {
  /** The place line of a day (`YYYY-MM-DD`), or "". */
  ofDay: (day: string) => string;
  /** The place subtitle of a month card (`YYYY-MM`), or "". */
  ofMonth: (month: string) => string;
}

const lastDay = (month: string): string => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, m ?? 1, 0)).toISOString().slice(0, 10);
};

export function usePlaceLabels(
  workspace: string | null,
  /** The months in view: those of the loaded photos (Days, All) or of the cards (Months, Years). */
  months: readonly string[],
  enabled: boolean,
): PlaceLabels {
  const [days, setDays] = useState<PlaceGroups>({});
  const [monthly, setMonthly] = useState<PlaceGroups>({});
  const asked = useRef(new Set<string>());
  const scope = useRef<string | null>(null);

  const key = months.join(",");
  useEffect(() => {
    if (!workspace || !enabled) return;
    if (scope.current !== workspace) {
      scope.current = workspace;
      asked.current = new Set();
      setDays({});
      setMonthly({});
    }
    for (const month of months) {
      if (asked.current.has(month) || !/^\d{4}-\d{2}$/.test(month)) continue;
      asked.current.add(month);
      const from = `${month}-01`;
      const to = lastDay(month);
      fetchMediaPlaces(workspace, "day", from, to).then(
        (groups) => {
          if (scope.current !== workspace) return;
          setDays((prev) => ({ ...prev, ...groups }));
          // A month's places are its days' places, merged and ordered by photo count.
          const merged = new Map<string, number>();
          for (const list of Object.values(groups))
            for (const p of list)
              merged.set(p.place, (merged.get(p.place) ?? 0) + p.count);
          const list = [...merged]
            .map(([place, count]) => ({ place, count }))
            .sort((a, b) => b.count - a.count || a.place.localeCompare(b.place));
          setMonthly((prev) => ({ ...prev, [month]: list }));
        },
        () => asked.current.delete(month),
      );
    }
    // `key` stands for `months`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, enabled, key]);

  return useMemo(
    () => ({
      ofDay: (day) => dayPlaceLabel(days[day]),
      ofMonth: (month) => monthPlaceLabel(monthly[month]),
    }),
    [days, monthly],
  );
}
