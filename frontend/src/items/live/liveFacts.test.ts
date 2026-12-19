/**
 * @file liveFacts.test.ts
 * @description Tests the live photo and burst facts read off a tile's row.
 */
import { describe, expect, it } from "vitest";
import { burstCount, hasEmbeddedMotion, isAppleLive, isBurst, isLivePhoto, tileLabel } from "./liveFacts";
import type { Item } from "@/items/types";

const row = (extra: Partial<Item>): Item => ({ id: "a", name: "IMG_1.HEIC", mime: "image/heic", meta: null, ...extra }) as Item;

describe("liveFacts", () => {
  it("knows Apple live photos and motion photos", () => {
    expect(isAppleLive(row({ mediaGroup: "live:U1", groupCount: 2 }))).toBe(true);
    expect(isAppleLive(row({ mediaGroup: "live:U1", groupCount: 1 }))).toBe(false);
    expect(isAppleLive(row({ mediaGroup: "live:U1", groupCount: 2, mime: "video/quicktime" }))).toBe(false);
    expect(hasEmbeddedMotion(row({ meta: { motion: { offset: 5, length: 9 } } }))).toBe(true);
    expect(isLivePhoto(row({ meta: { motion: { offset: 5, length: 9 } } }))).toBe(true);
    expect(isLivePhoto(row({}))).toBe(false);
  });

  it("counts a burst only from its cover with more than one frame", () => {
    expect(burstCount(row({ mediaGroup: "burst:B", groupCount: 12 }))).toBe(12);
    expect(burstCount(row({ mediaGroup: "burst:B", groupCount: 1 }))).toBe(0);
    expect(burstCount(row({ mediaGroup: "live:U", groupCount: 2 }))).toBe(0);
    expect(isBurst(row({ mediaGroup: "burst:B" }))).toBe(true);
  });

  it("labels tiles", () => {
    expect(tileLabel(row({ mediaGroup: "live:U1", groupCount: 2 }))).toBe("IMG_1.HEIC, Live Photo");
    expect(tileLabel(row({ mediaGroup: "burst:B", groupCount: 12 }))).toBe("IMG_1.HEIC, burst of 12 photos");
    expect(tileLabel(row({}))).toBe("IMG_1.HEIC");
  });
});
