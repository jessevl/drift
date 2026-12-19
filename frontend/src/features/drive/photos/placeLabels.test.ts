/**
 * @file placeLabels.test.ts
 * @description The wording of places in the timeline, and which months the rows in view ask places for.
 * Used by: Vitest.
 */
import { describe, expect, it } from "vitest";
import { dayPlaceLabel, monthPlaceLabel } from "./placeLabels";
import { monthsOfRows } from "./placeMonths";
import type { TimelineRow } from "./rowsModel";

const p = (place: string, count = 1) => ({ place, count });

describe("dayPlaceLabel", () => {
  it("shows the one place when every geotagged photo of the day is from it", () => {
    expect(dayPlaceLabel([p("Lisbon, Portugal", 9)])).toBe("Lisbon, Portugal");
  });

  it("names the busiest place and counts the others", () => {
    expect(dayPlaceLabel([p("Lisbon, Portugal", 5), p("Sintra, Portugal", 2)])).toBe(
      "Lisbon, Portugal and 1 more place",
    );
    expect(
      dayPlaceLabel([p("Lisbon, Portugal", 5), p("Sintra, Portugal"), p("Cascais, Portugal")]),
    ).toBe("Lisbon, Portugal and 2 more places");
  });

  it("is empty without places", () => {
    expect(dayPlaceLabel(undefined)).toBe("");
    expect(dayPlaceLabel([])).toBe("");
  });
});

describe("monthPlaceLabel", () => {
  it("lists the two busiest cities and counts the rest", () => {
    expect(monthPlaceLabel([p("Lisbon, Portugal", 9)])).toBe("Lisbon");
    expect(monthPlaceLabel([p("Lisbon, Portugal", 9), p("Porto, Portugal", 3)])).toBe(
      "Lisbon, Porto",
    );
    expect(
      monthPlaceLabel([p("Lisbon, Portugal", 9), p("Porto, Portugal", 3), p("Faro, Portugal"), p("Braga, Portugal")]),
    ).toBe("Lisbon, Porto and 2 more");
    expect(monthPlaceLabel(undefined)).toBe("");
  });
});

describe("monthsOfRows", () => {
  const day = (d: string) => ({ kind: "day", day: d }) as TimelineRow;
  const cards = (...periods: string[]) =>
    ({
      kind: "cards",
      cards: periods.map((period) => ({ kind: "month", period })),
    }) as unknown as TimelineRow;

  it("lists the months of day headers and month cards once, in order", () => {
    expect(
      monthsOfRows([day("2026-10-12"), day("2026-10-11"), day("2026-09-30"), undefined]),
    ).toEqual(["2026-10", "2026-09"]);
    expect(monthsOfRows([cards("2026-10", "2026-09"), cards("2026-08")])).toEqual([
      "2026-10",
      "2026-09",
      "2026-08",
    ]);
    expect(monthsOfRows([])).toEqual([]);
  });
});
