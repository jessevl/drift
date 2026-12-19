/**
 * @file usePhotosOpen.test.tsx
 * @description Tests how a tile opens Quick Look: in the click itself and nothing else (the plain link navigation is held back), then the timeline's origin and the route change in later tasks, never if Quick Look was closed meanwhile.
 * Used by: Vitest.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeItem } from "@/test-utils/items";
import type { Item } from "@/items/types";

const push = vi.fn();
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ history: { push } }) }));

const { usePhotosSelection } = await import("./usePhotosSelection");
const { useQuickLookStore } = await import("@/stores/quickLookStore");
const { usePhotosContextStore } = await import("@/stores/photosContextStore");

const items = [makeItem({ id: "a", type: "file", name: "a.jpg" }), makeItem({ id: "b", type: "file", name: "b.jpg" })];

function setup() {
  return renderHook(() =>
    usePhotosSelection({
      items,
      filter: "all",
      timeline: {} as never,
      summary: { total: 2, refresh: vi.fn() } as never,
      commands: {} as never,
    }),
  );
}

describe("opening a photo from the timeline", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "requestAnimationFrame"] });
    push.mockReset();
    useQuickLookStore.setState({ open: false, items: [], index: 0 });
    usePhotosContextStore.setState({ origin: null });
  });
  afterEach(() => vi.useRealTimers());

  it("opens Quick Look in the click and moves the origin and the route to later tasks", () => {
    const { result } = setup();
    const event = { preventDefault: vi.fn() };
    act(() => result.current.onOpen(items[1] as Item, event as never));
    expect(event.preventDefault).toHaveBeenCalled();
    expect(useQuickLookStore.getState().open).toBe(true);
    expect(useQuickLookStore.getState().items[useQuickLookStore.getState().index]?.id).toBe("b");
    expect(usePhotosContextStore.getState().origin).toBeNull();
    expect(push).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(17));
    expect(usePhotosContextStore.getState().origin?.items).toHaveLength(2);
    expect(push).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(40));
    expect(push).toHaveBeenCalledWith("/i/b");
  });

  it("does not go on to the route when Quick Look was closed in between", () => {
    const { result } = setup();
    act(() => result.current.onOpen(items[0] as Item, { preventDefault: vi.fn() } as never));
    act(() => useQuickLookStore.getState().close());
    act(() => void vi.advanceTimersByTime(100));
    expect(usePhotosContextStore.getState().origin).toBeNull();
    expect(push).toHaveBeenCalledTimes(1); // the close's own way back to Photos
    expect(push).not.toHaveBeenCalledWith("/i/a");
  });
});
