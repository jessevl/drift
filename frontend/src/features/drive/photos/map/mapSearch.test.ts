/**
 * @file mapSearch.test.ts
 * @description The map's URL state: a bad value is dropped, a trip's dates and an album pass through, the year chips become date ranges (Earlier ends where the chips begin), and the address round-trips.
 */
import { describe, expect, it } from "vitest";
import { filtersOf, mapHref, parseMapSearch, tripMapHref, yearChips } from "./mapSearch";

describe("parseMapSearch", () => {
  it("keeps good values and drops bad ones", () => {
    expect(parseMapSearch({ filter: "favorites", year: "2025", from: "2026-05-01", to: "2026-05-08", album: "abc123" })).toEqual({
      filter: "favorites", year: "2025", from: "2026-05-01", to: "2026-05-08", album: "abc123",
    });
    expect(parseMapSearch({ filter: "x", year: "20x5", from: "May 1", to: 5, album: "a b;" })).toEqual({});
  });

  it("round-trips through the address", () => {
    const search = { filter: "videos" as const, year: "earlier" };
    expect(mapHref(search)).toBe("/drive/photos/map?filter=videos&year=earlier");
    expect(mapHref()).toBe("/drive/photos/map");
  });
});

describe("year chips and filters", () => {
  it("names the three newest years and where Earlier begins", () => {
    expect(yearChips([2019, 2026, 2025, 2024, 2025, 2021])).toEqual({ years: [2026, 2025, 2024], earlierBefore: 2024 });
    expect(yearChips([2026, 2025])).toEqual({ years: [2026, 2025], earlierBefore: null });
  });

  it("turns a chip into a date range, and a trip's own dates win over it", () => {
    expect(filtersOf({ year: "2025" }, 2024)).toEqual({ from: "2025-01-01", to: "2026-01-01" });
    expect(filtersOf({ year: "earlier" }, 2024)).toEqual({ to: "2024-01-01" });
    expect(filtersOf({ year: "2025", from: "2026-05-01", to: "2026-05-08", filter: "favorites" }, 2024)).toEqual({ from: "2026-05-01", to: "2026-05-08", starred: true });
    expect(filtersOf({ album: "abc", filter: "videos" }, null)).toEqual({ album: "abc", video: true });
  });
});

describe("tripMapHref", () => {
  it("covers the trip's days, ending the day after the last one", () => {
    expect(tripMapHref("2026-05-01 00:00:00.000Z", "2026-05-07 23:59:59.999Z")).toBe("/drive/photos/map?from=2026-05-01&to=2026-05-08");
    expect(tripMapHref("2026-05-01 00:00:00.000Z", "2026-05-08 00:00:00.000Z")).toBe("/drive/photos/map?from=2026-05-01&to=2026-05-08");
    expect(tripMapHref("bad", "bad")).toBe("/drive/photos/map");
  });
});
