/**
 * @file memoryText.test.ts
 * @description Tests the lines on a Memories card: "One year ago" for On this day, the memory's own title for trips and highlights.
 * Used by: Vitest.
 */
import { describe, expect, it } from "vitest";
import { memoryCardText, yearsAgo } from "./memoryText";

const NOW = new Date("2026-10-20T10:00:00Z");

describe("yearsAgo", () => {
  it("spells small numbers and counts the rest", () => {
    expect(yearsAgo(1)).toBe("One year ago");
    expect(yearsAgo(3)).toBe("Three years ago");
    expect(yearsAgo(12)).toBe("12 years ago");
    expect(yearsAgo(0)).toBe("Earlier");
  });
});

describe("memoryCardText", () => {
  it("reads an On this day memory by how long ago it was, with its date and count", () => {
    expect(memoryCardText({ kind: "on-this-day", kicker: "On this day", title: "20 October 2025", itemCount: 42, startAt: "2025-10-20 00:00:00.000Z" }, NOW)).toEqual({
      title: "One year ago",
      subtitle: "20 October 2025 · 42 photos",
    });
  });

  it("keeps the title of a trip and adds its kind and count", () => {
    expect(memoryCardText({ kind: "trip", kicker: "Trip", title: "Lisbon", itemCount: 1, startAt: "2025-05-01 00:00:00.000Z" }, NOW)).toEqual({ title: "Lisbon", subtitle: "Trip · 1 photo" });
  });
});
