/**
 * @file sizeGestures.test.tsx
 * @description Tests the Photo size gestures and controls: the continuous gesture scale and its step thresholds, the wheel factor, the scroll position that keeps the photo under the fingers in place, the hook on Ctrl/Cmd + wheel, a touch pinch and Safari's gesture events (with the point it reports and `preventDefault`), every size step changing the tile height in Days and All and the columns in Months and Years, and the phone's slider and Group pill.
 * Used by: Vitest.
 */
import { useRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { makeItem } from "@/test-utils/items";
import { SIZE_STEPS, type PhotoSize } from "@/lib/photosSize";
import { anchoredScrollTop, buildRows, rowOffsets, type TimelineRow } from "./rowsModel";
import { feedScale, STEP_RATIO, useZoomGestures, wheelFactor, type Direction, type ZoomPoint } from "./useZoomGestures";
import { PhotoSizeControl } from "./PhotoSizeControl";

const photo = (id: string, takenAt: string) =>
  makeItem({ id, type: "file", name: `${id}.jpg`, mime: "image/jpeg", takenAt, meta: { width: 1600, height: 1067 } });
const items = Array.from({ length: 30 }, (_, i) => photo(`p${i}`, `2026-10-${String(12 - Math.floor(i / 6)).padStart(2, "0")} 1${i % 6}:00:00.000Z`));
const months = [
  { month: "2026-10", count: 30, cover: null },
  { month: "2026-09", count: 4, cover: null },
  { month: "2026-08", count: 4, cover: null },
  { month: "2025-07", count: 4, cover: null },
];
const rowsAt = (zoom: "days" | "all" | "months" | "years", size: PhotoSize): TimelineRow[] =>
  buildRows({ zoom, size, width: 1000, maxTileHeight: 630, items, months, newestLoaded: true, oldestLoaded: true });

describe("feedScale", () => {
  it("steps once the gesture passes a step's ratio, then starts again", () => {
    const state = { scale: 1 };
    expect(feedScale(state, 1.1)).toBeNull();
    expect(feedScale(state, 1.15)).toBe("bigger");
    expect(state.scale).toBe(1);
    expect(feedScale(state, 1 / STEP_RATIO)).toBe("smaller");
  });

  it("walks through several steps in one long pinch", () => {
    const state = { scale: 1 };
    const steps: Direction[] = [];
    for (let i = 0; i < 40; i++) {
      const step = feedScale(state, 1.03);
      if (step) steps.push(step);
    }
    expect(steps.length).toBeGreaterThanOrEqual(4);
    expect(new Set(steps)).toEqual(new Set(["bigger"]));
  });

  it("ignores factors that are not a scale", () => {
    const state = { scale: 1 };
    expect(feedScale(state, 0)).toBeNull();
    expect(feedScale(state, Number.NaN)).toBeNull();
    expect(state.scale).toBe(1);
  });
});

describe("wheelFactor", () => {
  it("makes one step of a mouse notch and less of a trackpad's small events", () => {
    expect(wheelFactor(-100)).toBeGreaterThan(STEP_RATIO);
    expect(wheelFactor(100)).toBeLessThan(1 / STEP_RATIO);
    expect(wheelFactor(-4)).toBeLessThan(STEP_RATIO);
    // Lines (Firefox) count as about 16 px.
    expect(wheelFactor(-3, 1)).toBeCloseTo(wheelFactor(-48), 6);
  });
});

describe("size steps change the layout", () => {
  const tileHeight = (rows: TimelineRow[]) => rows.find((row) => row.kind === "tiles")?.height ?? 0;
  const cardsPerRow = (rows: TimelineRow[]) => (rows.find((row) => row.kind === "cards") as Extract<TimelineRow, { kind: "cards" }> | undefined)?.cards.length ?? 0;

  it.each(["days", "all"] as const)("every step makes the %s tiles taller", (zoom) => {
    const heights = Array.from({ length: SIZE_STEPS }, (_, size) => tileHeight(rowsAt(zoom, size as PhotoSize)));
    for (let i = 1; i < heights.length; i++) expect(heights[i]).toBeGreaterThan(heights[i - 1] ?? 0);
  });

  it.each(["months", "years"] as const)("every step makes the %s cards bigger", (zoom) => {
    const sides = Array.from({ length: SIZE_STEPS }, (_, size) => (rowsAt(zoom, size as PhotoSize).find((row) => row.kind === "cards") as Extract<TimelineRow, { kind: "cards" }>).side);
    for (let i = 1; i < sides.length; i++) expect(sides[i]).toBeGreaterThan(sides[i - 1] ?? 0);
    if (zoom === "months") expect(cardsPerRow(rowsAt(zoom, 0))).toBeGreaterThan(cardsPerRow(rowsAt(zoom, 4)));
  });
});

describe("anchoredScrollTop", () => {
  it("puts the photo's row back under the pointer after a size change", () => {
    const small = rowsAt("days", 1);
    const large = rowsAt("days", 3);
    const anchor = { id: "p13", ratio: 0.5, offset: 300 };
    const { starts } = rowOffsets(large);
    const top = anchoredScrollTop(large, starts, anchor, 120);
    const index = large.findIndex((row) => row.kind === "tiles" && row.items.some((item) => item.id === "p13"));
    const row = large[index];
    expect(top).toBe(Math.round(120 + (starts[index] ?? 0) + 0.5 * (row?.height ?? 0) - 300));
    expect(anchoredScrollTop(small, rowOffsets(small).starts, { id: "nope", ratio: 0, offset: 0 }, 0)).toBeNull();
  });

  it("never scrolls above the top", () => {
    const rows = rowsAt("days", 4);
    expect(anchoredScrollTop(rows, rowOffsets(rows).starts, { id: "p0", ratio: 0, offset: 800 }, 0)).toBe(0);
  });
});

function Harness({ onStep }: { onStep: (direction: Direction, at?: ZoomPoint) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useZoomGestures(ref, onStep);
  return <div ref={ref} data-testid="zone" />;
}

describe("useZoomGestures", () => {
  it("steps on Ctrl or Cmd + wheel at the pointer and keeps the page from zooming; a plain wheel scrolls", () => {
    const onStep = vi.fn();
    render(<Harness onStep={onStep} />);
    const zone = screen.getByTestId("zone");
    const wheel = (init: WheelEventInit) => {
      const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
      zone.dispatchEvent(event);
      return event;
    };
    expect(wheel({ deltaY: -120 }).defaultPrevented).toBe(false);
    expect(onStep).not.toHaveBeenCalled();
    expect(wheel({ deltaY: -120, ctrlKey: true, clientX: 40, clientY: 60 }).defaultPrevented).toBe(true);
    expect(onStep).toHaveBeenLastCalledWith("bigger", { x: 40, y: 60 });
    wheel({ deltaY: 120, metaKey: true, clientX: 5, clientY: 6 });
    expect(onStep).toHaveBeenLastCalledWith("smaller", { x: 5, y: 6 });
  });

  it("steps on a two-finger pinch at its middle", () => {
    const onStep = vi.fn();
    render(<Harness onStep={onStep} />);
    const zone = screen.getByTestId("zone");
    const touches = (spread: number) => [
      { clientX: 100 - spread, clientY: 200, identifier: 0, target: zone },
      { clientX: 100 + spread, clientY: 200, identifier: 1, target: zone },
    ];
    fireEvent.touchStart(zone, { touches: touches(20) });
    for (let spread = 22; spread <= 60; spread += 2) fireEvent.touchMove(zone, { touches: touches(spread) });
    expect(onStep).toHaveBeenCalledWith("bigger", { x: 100, y: 200 });
    expect(onStep.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("steps on Safari's gesture events and prevents its page zoom", () => {
    const onStep = vi.fn();
    render(<Harness onStep={onStep} />);
    const zone = screen.getByTestId("zone");
    const gesture = (type: string, scale: number) => {
      const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, clientX: 7, clientY: 8 });
      zone.dispatchEvent(event);
      return event;
    };
    expect(gesture("gesturestart", 1).defaultPrevented).toBe(true);
    gesture("gesturechange", 0.9);
    expect(gesture("gesturechange", 0.7).defaultPrevented).toBe(true);
    expect(onStep).toHaveBeenCalledWith("smaller", { x: 7, y: 8 });
  });
});

describe("PhotoSizeControl", () => {
  it("is a labelled size slider with the small and large tile glyphs, and a Group pill", () => {
    const onSize = vi.fn();
    const onGroup = vi.fn();
    render(<PhotoSizeControl size={1} onSize={onSize} zoom="days" onGroup={onGroup} />);
    const slider = screen.getByRole("slider", { name: "Photo size" });
    expect(slider).toHaveAttribute("aria-valuetext", "Small");
    expect(slider.closest("label")?.querySelectorAll("svg")).toHaveLength(2);
    fireEvent.change(slider, { target: { value: "3" } });
    expect(onSize).toHaveBeenCalledWith(3);
    fireEvent.click(screen.getByRole("button", { name: /Group/ }));
    expect(onGroup).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Group/ })).toHaveTextContent("Days");
  });
});
