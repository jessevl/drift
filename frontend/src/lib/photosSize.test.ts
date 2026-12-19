/**
 * @file photosSize.test.ts
 * @vitest-environment jsdom
 * @description The photo size model: the default is today's size where there is room, stepping stops at the ends, every step gives a different row height and card column count at any width (phones included) and clamps to the viewport, and the stored choice survives only valid values.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SIZE,
  SIZE_FACTORS,
  SIZE_STEPS,
  SIZE_STORAGE_KEY,
  cardColumnsFor,
  photosPerRow,
  readStoredSize,
  scaledTarget,
  stepSize,
  storeSize,
} from "./photosSize";

describe("photosSize", () => {
  beforeEach(() => localStorage.clear());

  it("has five steps and the default keeps today's size where there is room", () => {
    expect(SIZE_FACTORS).toHaveLength(SIZE_STEPS);
    expect(SIZE_FACTORS[DEFAULT_SIZE]).toBe(1);
    expect(scaledTarget(168, DEFAULT_SIZE, 900)).toBe(168);
    expect(scaledTarget(168, DEFAULT_SIZE, 1600)).toBe(168);
    expect(cardColumnsFor(920, DEFAULT_SIZE)).toBe(4);
  });

  it("steps and stops at the ends", () => {
    expect(stepSize(2, "bigger")).toBe(3);
    expect(stepSize(2, "smaller")).toBe(1);
    expect(stepSize(4, "bigger")).toBe(4);
    expect(stepSize(0, "smaller")).toBe(0);
  });

  it.each([360, 390, 700, 1000, 1400, 2400])("gives five different row heights at %i px, ending at one photo per row", (width) => {
    const targets = [0, 1, 2, 3, 4].map((step) => scaledTarget(168, step as 0 | 1 | 2 | 3 | 4, width));
    for (let i = 1; i < targets.length; i++) expect(targets[i] ?? 0).toBeGreaterThan((targets[i - 1] ?? 0) * 1.2);
    expect(targets[4]).toBe(Math.round(width / 1.5));
    const counts = photosPerRow(width, 252);
    expect(counts[4]).toBe(1);
    for (let i = 1; i < counts.length; i++) expect(counts[i - 1] ?? 0).toBeGreaterThanOrEqual((counts[i] ?? 0) * 1.33 - 1e-9);
  });

  it("clamps to the viewport share", () => {
    expect(scaledTarget(168, 4, 2000, 280)).toBe(280);
    expect(scaledTarget(168, 0, 2000, 280)).toBeLessThan(280);
    expect(scaledTarget(168, 1, 0)).toBe(168);
  });

  it("gives one card column fewer per step, also on a phone", () => {
    const cols = (width: number) => [0, 1, 2, 3, 4].map((s) => cardColumnsFor(width, s as 0 | 1 | 2 | 3 | 4));
    expect(cols(1400)).toEqual([7, 6, 5, 4, 3]);
    expect(cols(920)).toEqual([5, 4, 3, 2, 1]);
    expect(cols(360)).toEqual([5, 4, 3, 2, 1]);
  });

  it("stores the choice and ignores invalid values", () => {
    expect(readStoredSize()).toBe(DEFAULT_SIZE);
    storeSize(3);
    expect(readStoredSize()).toBe(3);
    localStorage.setItem(SIZE_STORAGE_KEY, "9");
    expect(readStoredSize()).toBe(DEFAULT_SIZE);
    localStorage.setItem(SIZE_STORAGE_KEY, "abc");
    expect(readStoredSize()).toBe(DEFAULT_SIZE);
  });
});
