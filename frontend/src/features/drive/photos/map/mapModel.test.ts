/**
 * @file mapModel.test.ts
 * @description The map's small decisions and the Places list rows: marker sizes, the sheet's date range, the footer and names, and the list's expansion and search.
 */
import { describe, expect, it } from "vitest";
import type { PlaceNode } from "@/api/mapApi";
import { nearRule, clusterLabel, dateRangeLabel, footerText, markerSize, paddedBox, pointBox, spreadMarkers } from "./mapModel";
import { placeRows, searchPlaces, toggled } from "./placesTree";

describe("clusters", () => {
  it("sizes markers on a log scale between 44 and 76 px", () => {
    expect(markerSize(1)).toBe(44);
    expect(markerSize(100)).toBe(64);
    expect(markerSize(10_000_000)).toBe(76);
  });

  it("names a cluster for a screen reader", () => {
    expect(clusterLabel("Sintra, Portugal", 312)).toBe("Sintra, Portugal, 312 photos");
    expect(clusterLabel(undefined, 1)).toBe("1 photo");
  });

  it("boxes one photo and pads a flat place box", () => {
    expect(pointBox(10, 20)).toEqual([19.99995, 9.99995, 20.00005, 10.00005]);
    const [w, s, e, n] = paddedBox([5, 5, 5, 5]);
    expect(e - w).toBeCloseTo(0.002);
    expect(n - s).toBeCloseTo(0.002);
    expect(paddedBox([0, 0, 10, 10])).toEqual([0, 0, 10, 10]);
  });
});

describe("smart album from a place", () => {
  it("is a place-near rule around the box with half its diagonal as the radius", () => {
    const rule = nearRule([-9.5, 38.6, -9.0, 38.9], "Lisbon, Portugal");
    expect(rule.value.lat).toBeCloseTo(38.75, 3);
    expect(rule.value.lon).toBeCloseTo(-9.25, 3);
    expect(rule.value.radiusKm).toBeGreaterThan(20);
    expect(rule.value.radiusKm).toBeLessThan(40);
    expect(rule).toMatchObject({ field: "place", op: "near", value: { label: "Lisbon, Portugal" } });
  });

  it("keeps the centre across the antimeridian and bounds the radius", () => {
    expect(Math.abs(nearRule([179.5, -18, -179.5, -17], "Fiji").value.lon)).toBeCloseTo(180, 0);
    expect(nearRule([5, 5, 5, 5], "x").value.radiusKm).toBe(1);
    expect(nearRule([-180, -90, 180, 90], "World").value.radiusKm).toBe(2000);
  });
});

describe("wording", () => {
  it("writes the date range of a cell", () => {
    expect(dateRangeLabel("2026-11-08 10:00:00.000Z", "2026-11-09 12:00:00.000Z")).toBe("8–9 November 2026");
    expect(dateRangeLabel("2026-11-08 10:00:00.000Z", "2026-11-08 18:00:00.000Z")).toBe("8 November 2026");
    expect(dateRangeLabel("2026-10-30 10:00:00.000Z", "2026-11-02 12:00:00.000Z")).toBe("30 October – 2 November 2026");
    expect(dateRangeLabel("2025-12-30 10:00:00.000Z", "2026-01-02 12:00:00.000Z")).toBe("30 December 2025 – 2 January 2026");
    expect(dateRangeLabel("", "")).toBe("");
  });

  it("writes the footer", () => {
    expect(footerText(9426, 38)).toBe("9,426 photos with a location in 38 countries");
    expect(footerText(1, 1)).toBe("1 photo with a location in 1 country");
    expect(footerText(0, 0)).toBe("No photos with a location yet");
  });
});

const tree: PlaceNode[] = [
  {
    key: "PT", label: "Portugal", count: 10, box: [0, 0, 1, 1],
    children: [
      { key: "PT|11", label: "Lisbon", count: 7, box: [0, 0, 1, 1], children: [{ key: "PT|11|1", label: "Sintra", count: 4, box: [0, 0, 1, 1] }] },
      { key: "PT|13", label: "Porto", count: 3, box: [0, 0, 1, 1] },
    ],
  },
  { key: "NL", label: "Netherlands", count: 5, box: [0, 0, 1, 1] },
];

describe("places list", () => {
  it("shows countries, and the branches that are open", () => {
    expect(placeRows(tree, new Set(), "").map((r) => r.node.label)).toEqual(["Portugal", "Netherlands"]);
    const open = placeRows(tree, new Set(["PT", "PT|11"]), "");
    expect(open.map((r) => [r.node.label, r.depth])).toEqual([["Portugal", 0], ["Lisbon", 1], ["Sintra", 2], ["Porto", 1], ["Netherlands", 0]]);
    expect(open[0]).toMatchObject({ expandable: true, expanded: true });
    expect(open[4]).toMatchObject({ expandable: false, expanded: false });
  });

  it("opens the branches that hold a match and hides the rest, ignoring case and accents", () => {
    expect(placeRows(tree, new Set(), "sintra").map((r) => r.node.label)).toEqual(["Portugal", "Lisbon", "Sintra"]);
    expect(placeRows(tree, new Set(), "NETHER").map((r) => r.node.label)).toEqual(["Netherlands"]);
    expect(placeRows(tree, new Set(), "zzz")).toEqual([]);
  });

  it("toggles a branch without changing the old set", () => {
    const a = new Set(["PT"]);
    expect([...toggled(a, "PT")]).toEqual([]);
    expect([...toggled(a, "NL")].sort()).toEqual(["NL", "PT"]);
    expect([...a]).toEqual(["PT"]);
  });

  it("searches names for the dropdown: prefix matches first, then bigger places, with the place above as context", () => {
    expect(searchPlaces(tree, "sintra")).toEqual([{ node: expect.objectContaining({ label: "Sintra" }), context: ["Portugal", "Lisbon"] }]);
    expect(searchPlaces(tree, "  ")).toEqual([]);
    expect(searchPlaces(tree, "l").map((h) => h.node.label)).toEqual(["Lisbon", "Portugal", "Netherlands"]);
    expect(searchPlaces(tree, "l", 1)).toHaveLength(1);
    expect(searchPlaces(tree, "zzz")).toEqual([]);
  });
});

describe("spreadMarkers", () => {
  it("leaves apart markers alone and moves the smaller of two overlapping ones away from the bigger", () => {
    const apart = spreadMarkers([
      { key: "a", x: 0, y: 0, r: 22, count: 5 },
      { key: "b", x: 200, y: 0, r: 22, count: 5 },
    ]);
    expect(apart.size).toBe(0);
    const moved = spreadMarkers([
      { key: "big", x: 100, y: 100, r: 30, count: 86 },
      { key: "small", x: 110, y: 100, r: 22, count: 7 },
    ]);
    expect(moved.has("big")).toBe(false);
    const small = moved.get("small");
    expect(small?.dx).toBeGreaterThan(0);
    // After the move they no longer touch.
    expect(Math.hypot(110 + (small?.dx ?? 0) - 100, 100 + (small?.dy ?? 0) - 100)).toBeGreaterThanOrEqual(30 + 22);
  });
});
