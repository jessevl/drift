/**
 * @file usePhotosBoxSelection.test.tsx
 * @description Tests the Photos box selection: the edge-scroll step, a drag from a gap that selects the tiles it touches (and not a press on a tile), Shift adding to the selection, and a plain click on empty space clearing it.
 */
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useRef } from "react";
import { edgeStep, usePhotosBoxSelection } from "./usePhotosBoxSelection";

describe("edgeStep", () => {
  it("scrolls up near the top edge, down near the bottom edge, faster the closer, and not in between", () => {
    expect(edgeStep(300, 600)).toBe(0);
    expect(edgeStep(0, 600)).toBeLessThan(0);
    expect(edgeStep(40, 600)).toBeLessThan(0);
    expect(Math.abs(edgeStep(5, 600))).toBeGreaterThan(Math.abs(edgeStep(45, 600)));
    expect(edgeStep(590, 600)).toBeGreaterThan(0);
    expect(edgeStep(700, 600)).toBe(edgeStep(600, 600));
  });
});

function Harness({ onSelect, onClear }: { onSelect: (ids: string[], additive: boolean) => void; onClear: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { box, handlers } = usePhotosBoxSelection({ scrollRef: ref, onSelect, onClear, onStart: () => undefined });
  return (
    <div ref={ref} data-testid="scroller" {...handlers}>
      <div role="grid" tabIndex={-1}>
        <div data-photo-id="a" data-testid="a" />
        <div data-photo-id="b" data-testid="b" />
      </div>
      {box ? <div data-testid="box" /> : null}
    </div>
  );
}

/** jsdom has no layout: give the scroller and the tiles rectangles. */
function layout(root: HTMLElement) {
  const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  root.getBoundingClientRect = () => rect(0, 0, 400, 400);
  root.setPointerCapture = vi.fn();
  root.hasPointerCapture = () => false;
  const place = (id: string, left: number) => {
    const tile = root.querySelector<HTMLElement>(`[data-photo-id="${id}"]`);
    if (tile) tile.getBoundingClientRect = () => rect(left, 20, 100, 100);
  };
  place("a", 20);
  place("b", 220);
}

const mouse = { pointerType: "mouse", button: 0, pointerId: 1 };

describe("usePhotosBoxSelection", () => {
  it("selects the tiles a drag from the gap touches, shows the box, and clears on a plain click", () => {
    const onSelect = vi.fn();
    const onClear = vi.fn();
    const { getByTestId, queryByTestId } = render(<Harness onSelect={onSelect} onClear={onClear} />);
    const scroller = getByTestId("scroller");
    layout(scroller);
    fireEvent.pointerDown(scroller, { ...mouse, clientX: 5, clientY: 5 });
    fireEvent.pointerMove(scroller, { ...mouse, clientX: 150, clientY: 60 });
    expect(queryByTestId("box")).not.toBeNull();
    expect(onSelect).toHaveBeenLastCalledWith(["a"], false);
    fireEvent.pointerMove(scroller, { ...mouse, clientX: 300, clientY: 60 });
    expect(onSelect).toHaveBeenLastCalledWith(["a", "b"], false);
    // Shrinking the box takes a tile out again.
    fireEvent.pointerMove(scroller, { ...mouse, clientX: 150, clientY: 60 });
    expect(onSelect).toHaveBeenLastCalledWith(["a"], false);
    fireEvent.pointerUp(scroller, mouse);
    expect(queryByTestId("box")).toBeNull();
    expect(onClear).not.toHaveBeenCalled();

    fireEvent.pointerDown(scroller, { ...mouse, clientX: 380, clientY: 380 });
    fireEvent.pointerUp(scroller, mouse);
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("does not start on a tile or with a finger, and Shift adds", () => {
    const onSelect = vi.fn();
    const { getByTestId } = render(<Harness onSelect={onSelect} onClear={() => undefined} />);
    const scroller = getByTestId("scroller");
    layout(scroller);
    fireEvent.pointerDown(getByTestId("a"), { ...mouse, clientX: 30, clientY: 30 });
    fireEvent.pointerMove(scroller, { ...mouse, clientX: 300, clientY: 200 });
    fireEvent.pointerDown(scroller, { ...mouse, pointerType: "touch", clientX: 5, clientY: 5 });
    fireEvent.pointerMove(scroller, { ...mouse, pointerType: "touch", clientX: 300, clientY: 200 });
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.pointerDown(scroller, { ...mouse, shiftKey: true, clientX: 5, clientY: 5 });
    fireEvent.pointerMove(scroller, { ...mouse, shiftKey: true, clientX: 150, clientY: 60 });
    expect(onSelect).toHaveBeenLastCalledWith(["a"], true);
  });
});
