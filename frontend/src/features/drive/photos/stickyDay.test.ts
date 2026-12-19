/**
 * @file stickyDay.test.ts
 * @description Tests which day the sticky header names and which headers hide under it: the day above the pin line, none under a row of several short days, none while such a row's own headers slide under the band (their text would read through the glass, S10), and a day header inside the band hidden.
 * Used by: Vitest.
 */
import { describe, expect, it } from "vitest";
import type { TimelineRow } from "./rowsModel";
import { rowOffsets } from "./rowsModel";
import { headerUnderSticky, stickyDayOf } from "./stickyDay";

const day = (key: string, height = 40): TimelineRow => ({ kind: "day", key, height, at: key, day: key, label: key, count: "1 photo", ids: [key] });
const tiles = (key: string, heads = false, height = 120): TimelineRow => ({
  kind: "tiles",
  key,
  height,
  at: key,
  items: [],
  widths: [],
  tileHeight: height - 4,
  full: true,
  ...(heads ? { heads: [{ day: "d", label: "Thu, Aug 6", ids: [], start: 0, end: 1 }] } : {}),
});

const BAND = 40;

describe("stickyDayOf", () => {
  // day a at 0, its photos 40..160, day b at 160, its photos 200..320, a shared row 320..440, then day c at 440.
  const rows = [day("a"), tiles("a1"), day("b"), tiles("b1"), tiles("s", true), day("c")];
  const { starts } = rowOffsets(rows);

  it("names the day whose header is at or above the pin line", () => {
    expect(stickyDayOf(rows, starts, 50, BAND)?.key).toBe("a");
    expect(stickyDayOf(rows, starts, 170, BAND)?.key).toBe("b");
  });

  it("names nothing at the very top, and nothing under a row of several short days", () => {
    expect(stickyDayOf(rows, starts, 0, BAND)).toBeUndefined();
    expect(stickyDayOf(rows, starts, 330, BAND)).toBeUndefined();
  });

  it("steps aside while a shared row's own headers are in its band", () => {
    expect(stickyDayOf(rows, starts, 270, BAND)?.key).toBe("b");
    expect(stickyDayOf(rows, starts, 290, BAND)).toBeUndefined();
  });
});

describe("headerUnderSticky", () => {
  it("hides a day header inside the band, and nothing else", () => {
    expect(headerUnderSticky(day("b"), 150, 130, BAND)).toBe(true);
    expect(headerUnderSticky(day("b"), 175, 130, BAND)).toBe(false);
    expect(headerUnderSticky(tiles("b1"), 150, 130, BAND)).toBe(false);
  });
});
