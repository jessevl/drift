/**
 * @file PersonPhotos.test.tsx
 * @description Tests a person's photo list: only the lines in view are in the DOM however many photos are loaded, months keep their headings, the next page loads as the end comes near and a failed one waits for Retry, a click opens the photo or hands it to the cover picker.
 * Used by: Vitest.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "@/items/types";
import { makeItem } from "@/test-utils/items";

const fetchMedia = vi.fn();
vi.mock("@/api/mediaApi", () => ({ fetchMedia: (...args: unknown[]) => fetchMedia(...args) }));
vi.mock("@/items/children/Thumb", () => ({ Thumb: ({ size }: { size: string }) => <span data-testid="thumb" data-size={size} /> }));

import { useQuickLookStore } from "@/stores/quickLookStore";
import { groupByMonth, personLines, tileColumns } from "./peopleModel";
import { PersonPhotos } from "./PersonPhotos";

const WIDTH = 676; // five tiles of 132 px and their gaps
const photo = (i: number): Item => {
  const taken = new Date(Date.UTC(2026, 5, 30) - i * 6 * 3_600_000).toISOString().replace("T", " ");
  return makeItem({ id: `p${i}`, type: "file", name: `IMG_${i}.jpg`, mime: "image/jpeg", takenAt: taken });
};
const photos = (from: number, count: number) => Array.from({ length: count }, (_, i) => photo(from + i));

function List({ onPick }: { onPick?: (item: Item) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} data-testid="scroller" style={{ overflow: "auto" }}>
      <PersonPhotos workspace="w" person="ana" scrollRef={ref} {...(onPick ? { onPick } : {})} />
    </div>
  );
}

beforeEach(() => {
  fetchMedia.mockReset();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: WIDTH, height: 800, top: 0, left: 0, bottom: 800, right: WIDTH, x: 0, y: 0, toJSON: () => ({}) });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(WIDTH);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(800);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("PersonPhotos", () => {
  it("keeps only the lines in view in the DOM, with the months as headings", async () => {
    fetchMedia.mockResolvedValue({ items: photos(0, 4000), nextCursor: null, prevCursor: null });
    render(<List />);
    expect(await screen.findByRole("button", { name: "IMG_0.jpg" })).toBeInTheDocument();
    expect(screen.getAllByTestId("thumb").length).toBeLessThan(80);
    expect(screen.getAllByRole("heading", { level: 3 })[0]).toHaveTextContent("June 2026");
  });

  it("shows other photos after a scroll, and no more of them", async () => {
    fetchMedia.mockResolvedValue({ items: photos(0, 4000), nextCursor: null, prevCursor: null });
    render(<List />);
    await screen.findByRole("button", { name: "IMG_0.jpg" });
    const scroller = screen.getByTestId("scroller");
    act(() => {
      scroller.scrollTop = 40_000;
      fireEvent.scroll(scroller);
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: "IMG_0.jpg" })).toBeNull());
    expect(screen.getAllByTestId("thumb").length).toBeGreaterThan(10);
    expect(screen.getAllByTestId("thumb").length).toBeLessThan(80);
  });

  it("loads the next page before the end is in view, and none while one failed", async () => {
    fetchMedia
      .mockResolvedValueOnce({ items: photos(0, 50), nextCursor: "two", prevCursor: null })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ items: photos(50, 200), nextCursor: "three", prevCursor: null });
    render(<List />);
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(fetchMedia).toHaveBeenCalledTimes(2);
    expect(fetchMedia.mock.calls[1]?.[0]).toMatchObject({ person: "ana", cursor: "two" });
    fireEvent.click(retry);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetchMedia).toHaveBeenCalledTimes(3); // the end is far off now
  });

  it("opens a photo in Quick Look, or hands it over while choosing a cover", async () => {
    fetchMedia.mockResolvedValue({ items: photos(0, 3), nextCursor: null, prevCursor: null });
    const openFor = vi.spyOn(useQuickLookStore.getState(), "openFor").mockImplementation(() => undefined);
    const { unmount } = render(<List />);
    fireEvent.click(await screen.findByRole("button", { name: "IMG_1.jpg" }));
    expect(openFor).toHaveBeenCalledWith(expect.objectContaining({ length: 3 }), "p1");
    unmount();
    const onPick = vi.fn();
    render(<List onPick={onPick} />);
    fireEvent.click(await screen.findByRole("button", { name: "Use a face from IMG_2.jpg" }));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: "p2" }));
  });

  it("says so when the person has no photos", async () => {
    fetchMedia.mockResolvedValue({ items: [], nextCursor: null, prevCursor: null });
    render(<List />);
    expect(await screen.findByText("No photos of this person yet.")).toBeInTheDocument();
  });
});

describe("the lines of a person's photos", () => {
  it("fits whole square tiles in the width", () => {
    expect(tileColumns(WIDTH)).toEqual({ columns: 5, side: 132 });
    expect(tileColumns(366).columns).toBe(2);
    expect(tileColumns(100)).toEqual({ columns: 1, side: 100 });
  });

  it("starts each month with its heading and a new line", () => {
    const lines = personLines(groupByMonth(photos(0, 130), "en"), 50);
    expect(lines.map((line) => (line.kind === "heading" ? line.label : line.items.length))).toEqual(["June 2026", 50, 50, 17, "May 2026", 13]);
  });
});
