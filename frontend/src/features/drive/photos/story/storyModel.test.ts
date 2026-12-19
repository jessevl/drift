/**
 * @file storyModel.test.ts
 * @description The story's arithmetic: how many bars, which photos a bar stands for, which bar is current, and the caption.
 * Used by: Vitest.
 */
import { describe, expect, it } from "vitest";
import { makeItem } from "@/test-utils/items";
import {
  barCount,
  barRange,
  barState,
  captionOf,
  dateLabel,
  placeOf,
} from "./storyModel";

describe("bars", () => {
  it("gives a short story one bar per photo and a long one at most ten", () => {
    expect(barCount(0)).toBe(1);
    expect(barCount(3)).toBe(3);
    expect(barCount(10)).toBe(10);
    expect(barCount(500)).toBe(10);
  });

  it("splits the photos over the bars without gaps or overlaps", () => {
    for (const photos of [10, 11, 25, 99, 214]) {
      const seen: number[] = [];
      for (let bar = 0; bar < 10; bar++) {
        const [first, last] = barRange(bar, 10, photos);
        for (let i = first; i <= last; i++) seen.push(i);
      }
      expect(seen).toEqual(Array.from({ length: photos }, (_, i) => i));
    }
  });

  it("marks bars before the photo done, the one holding it current, and the rest ahead", () => {
    const states = Array.from({ length: 4 }, (_, bar) => barState(bar, 4, 4, 2));
    expect(states).toEqual(["done", "done", "current", "ahead"]);
    // 20 photos on 10 bars: photo 7 lives on bar 3.
    expect(barState(3, 10, 20, 7)).toBe("current");
    expect(barState(2, 10, 20, 7)).toBe("done");
    expect(barState(4, 10, 20, 7)).toBe("ahead");
  });
});

describe("caption", () => {
  it("reads the place and the date", () => {
    const photo = makeItem({
      id: "a",
      type: "file",
      takenAt: "2026-05-12 10:00:00.000Z",
      meta: { place: "Lisbon, Portugal" },
    });
    expect(placeOf(photo)).toBe("Lisbon, Portugal");
    expect(placeOf({ meta: { place: { city: "Porto", country: "Portugal" } } })).toBe("Porto, Portugal");
    expect(placeOf({ meta: { place: { geonameId: 1, cc: "PT", level: "city" } } })).toBe("");
    expect(dateLabel(photo.takenAt)).toBe("12 May 2026");
    expect(captionOf(photo)).toBe("Lisbon, Portugal · 12 May 2026");
    // The label fetched for the photo wins over a stored name; ids alone name nothing.
    expect(captionOf(photo, "Lisboa, Portugal")).toBe("Lisboa, Portugal · 12 May 2026");
    expect(captionOf(makeItem({ ...photo, meta: { place: { geonameId: 1, cc: "PT" } } }), "Paris, France")).toMatch(/^Paris, France · /);
  });

  it("leaves out what the photo does not have", () => {
    const plain = makeItem({ id: "b", type: "file", takenAt: "2026-05-12 10:00:00.000Z" });
    expect(captionOf(plain)).toBe("12 May 2026");
    expect(captionOf(makeItem({ id: "c", type: "file", takenAt: "" }))).toBe("");
  });
});
