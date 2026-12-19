/**
 * @file PhoneScrubber.test.tsx
 * @description The phone's date jump: hidden until the timeline scrolls, named by the month in view, dragged to a month with a bubble, and a jump on release (like the desktop scrubber); it fades again after scrolling stops.
 * Used by: Vitest.
 */
import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PhoneScrubber } from "./PhoneScrubber";
import { buildScrubber } from "./scrubberModel";

const model = buildScrubber([
  { month: "2026-10", count: 20 },
  { month: "2025-03", count: 20 },
  { month: "2024-07", count: 20 },
]);

function setup(onJump = vi.fn()) {
  const scroller = document.createElement("div");
  render(<PhoneScrubber model={model} current="2026-10" onJump={onJump} scrollRef={{ current: scroller }} />);
  // jsdom lays nothing out: the track is 600 px tall from y = 100.
  const track = screen.getByTestId("phone-scrubber");
  track.getBoundingClientRect = () => ({ x: 0, y: 100, top: 100, bottom: 700, left: 0, right: 48, width: 48, height: 600, toJSON: () => ({}) });
  const thumb = screen.getByTestId("phone-scrubber-thumb");
  thumb.setPointerCapture = vi.fn();
  return { scroller, thumb, onJump };
}

const at = (type: "pointerDown" | "pointerMove" | "pointerUp", el: Element, clientY: number) => {
  const event = createEvent[type](el, { clientY, pointerId: 1 });
  Object.defineProperty(event, "clientY", { value: clientY });
  fireEvent(el, event);
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("PhoneScrubber", () => {
  it("is invisible until the timeline scrolls, then fades out again", () => {
    const { scroller, thumb } = setup();
    expect(thumb.className).toContain("opacity-0");
    act(() => void scroller.dispatchEvent(new Event("scroll")));
    expect(thumb.className).toContain("opacity-100");
    act(() => void vi.advanceTimersByTime(2000));
    expect(thumb.className).toContain("opacity-0");
  });

  it("names the month in view for assistive tech", () => {
    const { thumb } = setup();
    expect(thumb).toHaveAttribute("aria-valuetext", "October 2026");
  });

  it("shows a bubble while dragging and jumps to the month under the finger on release", () => {
    const { scroller, thumb, onJump } = setup();
    act(() => void scroller.dispatchEvent(new Event("scroll")));
    at("pointerDown", thumb, 110);
    at("pointerMove", thumb, 690);
    expect(screen.getByTestId("scrubber-bubble")).toHaveTextContent(/2024/);
    expect(onJump).not.toHaveBeenCalled();
    at("pointerUp", thumb, 690);
    expect(onJump).toHaveBeenCalledWith(expect.stringMatching(/^2024-/));
    expect(screen.queryByTestId("scrubber-bubble")).toBeNull();
  });
});
