/**
 * @file useTimeline.test.ts
 * @description A jump replaces the window, and nothing may load more pages from the old window's cursors while the jump is in flight (they would land, out of order, in the new window).
 * Used by: vitest.
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaPage, MediaSearch } from "@/api/mediaApi";
import { makeItem } from "@/test-utils/items";
import { useTimeline } from "./useTimeline";

/** The unfiltered timeline, one object so the hook sees the same search on every render. */
const ALL: MediaSearch = { filter: "all" };

const fetchMedia = vi.fn();
vi.mock("@/api/mediaApi", () => ({
  fetchMedia: (...args: unknown[]) => fetchMedia(...args),
}));
vi.mock("@/stores/listingCache", () => ({
  readCachedListing: () => Promise.resolve(null),
  writeCachedListing: () => Promise.resolve(),
}));

const page = (
  ids: string[],
  nextCursor: string | null,
  prevCursor: string | null,
): MediaPage => ({
  items: ids.map((id) => makeItem({ id, type: "file" })),
  nextCursor,
  prevCursor,
});

describe("useTimeline", () => {
  beforeEach(() => fetchMedia.mockReset());

  it("does not load older pages from the old window while a jump is in flight", async () => {
    let finishJump: (p: MediaPage) => void = () => undefined;
    fetchMedia.mockImplementation((request?: { at?: string }) =>
      request?.at
        ? new Promise<MediaPage>((resolve) => {
            finishJump = resolve;
          })
        : Promise.resolve(page(["a"], "old-cursor", null)),
    );
    const { result } = renderHook(() => useTimeline("ws", ALL));
    await act(async () => undefined);
    expect(result.current.olderCursor).toBe("old-cursor");

    act(() => result.current.jump("2025-03"));
    fetchMedia.mockClear();
    act(() => result.current.loadOlder());
    expect(fetchMedia).not.toHaveBeenCalled();

    await act(async () => finishJump(page(["b"], "new-cursor", "up")));
    expect(result.current.olderCursor).toBe("new-cursor");
    act(() => result.current.loadOlder());
    expect(fetchMedia).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: "new-cursor" }),
    );
  });

  it("shows the last first page at once when the timeline is opened again", async () => {
    fetchMedia.mockResolvedValue(page(["x", "y"], "next", null));
    const first = renderHook(() => useTimeline("warm-ws", ALL));
    await act(async () => undefined);
    expect(first.result.current.items).toHaveLength(2);
    first.unmount();

    let answer: (p: MediaPage) => void = () => undefined;
    fetchMedia.mockReturnValue(
      new Promise<MediaPage>((resolve) => {
        answer = resolve; // the server has not answered yet
      }),
    );
    const again = renderHook(() => useTimeline("warm-ws", ALL));
    expect(again.result.current.items.map((item) => item.id)).toEqual([
      "x",
      "y",
    ]);
    expect(again.result.current.loading).toBe(false);
    await act(async () => answer(page(["x"], null, null)));
  });

  it("puts photos back at their place by capture time before the server answers", async () => {
    const at = (id: string, takenLocal: string) => makeItem({ id, type: "file", takenAt: takenLocal, takenLocal });
    fetchMedia.mockResolvedValue({
      items: [at("n", "2026-10-03 10:00:00.000Z"), at("o", "2026-10-01 10:00:00.000Z")],
      nextCursor: null,
      prevCursor: null,
    });
    const { result } = renderHook(() => useTimeline("undo-ws", ALL));
    await act(async () => undefined);
    act(() => result.current.removeItems(["n"]));
    expect(result.current.items.map((item) => item.id)).toEqual(["o"]);
    act(() => result.current.restoreItems([at("n", "2026-10-03 10:00:00.000Z")]));
    expect(result.current.items.map((item) => item.id)).toEqual(["n", "o"]);
    // Restoring twice does not double a photo.
    act(() => result.current.restoreItems([at("n", "2026-10-03 10:00:00.000Z")]));
    expect(result.current.items).toHaveLength(2);
  });
});
