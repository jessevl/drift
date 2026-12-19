/**
 * @file MemoryStory.test.tsx
 * @description The story viewer: it opens on the first photo with its title and place, advances on a timer (fake timers), pauses on a hold or Space, steps with taps and arrow keys, closes with Escape, offers Open in timeline and Hide, preloads the next two photos, and with reduced motion neither advances nor animates.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeItem } from "@/test-utils/items";

const api = { fetchMemoryItems: vi.fn() };
vi.mock("@/api/memoriesApi", () => ({
  fetchMemoryItems: (...a: unknown[]) => api.fetchMemoryItems(...a),
}));
let reduced = false;
vi.mock("@frameer/hooks/useMobileDetection", () => ({
  usePrefersReducedMotion: () => reduced,
}));
const preload = vi.fn();
vi.mock("@/items/children/useThumbUrl", () => ({
  useThumbUrl: (item: { thumbs: Record<string, string> | null }) =>
    item.thumbs ? `/thumb/${item.thumbs.m}` : null,
  preloadThumbnails: (...a: unknown[]) => preload(...a),
}));

const { MemoryStory } = await import("./MemoryStory");

const photo = (id: string, place?: string) =>
  makeItem({
    id,
    type: "file",
    name: `${id}.jpg`,
    mime: "image/jpeg",
    takenAt: "2026-05-12 10:00:00.000Z",
    thumbs: { m: id },
    meta: place ? { place } : null,
  });
const photos = ["a", "b", "c", "d"].map((id) => photo(id, "Lisbon, Portugal"));
const memory = {
  id: "m1",
  kind: "trip" as const,
  kicker: "Trip",
  title: "Lisbon, May 2026",
  itemCount: 4,
  startAt: "2026-05-09 00:00:00.000Z",
  endAt: "2026-05-17 00:00:00.000Z",
};

function open() {
  const handlers = {
    onClose: vi.fn(),
    onOpenInTimeline: vi.fn(),
    onHide: vi.fn(),
    onShowOnMap: vi.fn(),
    onSaveAlbum: vi.fn(),
  };
  render(<MemoryStory memoryId="m1" {...handlers} />);
  return handlers;
}

/** The photo in view: the last slide (a leaving one sits under it during the cross-fade). */
const shown = () =>
  screen.getAllByTestId("story-slide").at(-1)?.querySelector("img[alt$='.jpg']");

async function ready() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  reduced = false;
  preload.mockClear();
  api.fetchMemoryItems.mockReset();
  api.fetchMemoryItems.mockResolvedValue({
    memory,
    items: photos,
    nextCursor: null,
  });
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe("MemoryStory", () => {
  it("opens as a dialog on the first photo with the title, the place and the date", async () => {
    open();
    await ready();
    expect(
      screen.getByRole("dialog", { name: "Trip, Lisbon, May 2026" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Lisbon, May 2026" })).toBeInTheDocument();
    expect(screen.getByText("Lisbon, Portugal · 12 May 2026")).toBeInTheDocument();
    expect(shown()).toHaveAttribute("src", "/thumb/a");
    expect(screen.getByTestId("story-bars").children).toHaveLength(4);
  });

  it("moves on every four seconds, with a short cross-fade, and preloads the next two photos", async () => {
    open();
    await ready();
    expect(preload).toHaveBeenLastCalledWith([photos[1], photos[2]], "l");
    act(() => void vi.advanceTimersByTime(4000));
    expect(shown()).toHaveAttribute("src", "/thumb/b");
    // The photo that was up stays underneath while the new one fades in.
    expect(screen.getAllByTestId("story-slide")).toHaveLength(2);
    act(() => void vi.advanceTimersByTime(300));
    expect(screen.getAllByTestId("story-slide")).toHaveLength(1);
    expect(preload).toHaveBeenLastCalledWith([photos[2], photos[3]], "l");
  });

  it("shows a trip on the map, with the memory's own dates", async () => {
    const handlers = open();
    await ready();
    act(() => screen.getByRole("button", { name: "Show on map" }).click());
    expect(handlers.onShowOnMap).toHaveBeenCalledWith(expect.objectContaining({ id: "m1", startAt: "2026-05-09 00:00:00.000Z" }));
  });

  it("pauses on a hold and on Space", async () => {
    open();
    await ready();
    const forward = screen.getAllByRole("button", { hidden: true }).find(
      (b) => b.className.includes("cursor-e-resize"),
    ) as HTMLElement;
    fireEvent.pointerDown(forward);
    act(() => void vi.advanceTimersByTime(20_000));
    expect(shown()).toHaveAttribute("src", "/thumb/a");
    fireEvent.pointerUp(forward);
    act(() => void vi.advanceTimersByTime(4000));
    expect(shown()).toHaveAttribute("src", "/thumb/b");

    fireEvent.keyDown(document, { key: " " });
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(20_000));
    expect(shown()).toHaveAttribute("src", "/thumb/b");
    fireEvent.keyDown(document, { key: " " });
    act(() => void vi.advanceTimersByTime(4000));
    expect(shown()).toHaveAttribute("src", "/thumb/c");
  });

  it("steps with the arrow keys and the buttons, and closes with Escape", async () => {
    const { onClose } = open();
    await ready();
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(shown()).toHaveAttribute("src", "/thumb/b");
    fireEvent.keyDown(document, { key: "ArrowLeft" });
    expect(shown()).toHaveAttribute("src", "/thumb/a");
    fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
    expect(shown()).toHaveAttribute("src", "/thumb/b");
    fireEvent.click(screen.getByRole("button", { name: "Previous photo" }));
    expect(shown()).toHaveAttribute("src", "/thumb/a");
    expect(screen.getByRole("button", { name: "Previous photo" })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("opens the photo in view in the timeline and hides the memory", async () => {
    const { onOpenInTimeline, onHide, onSaveAlbum } = open();
    await ready();
    fireEvent.keyDown(document, { key: "ArrowRight" });
    fireEvent.click(screen.getByRole("button", { name: "Open in timeline" }));
    expect(onOpenInTimeline).toHaveBeenCalledWith(photos[1]);
    fireEvent.click(screen.getByRole("button", { name: "Add to album" }));
    expect(onSaveAlbum).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Hide this memory" }));
    expect(onHide).toHaveBeenCalled();
  });

  it("with reduced motion nothing advances or animates by itself", async () => {
    reduced = true;
    open();
    await ready();
    act(() => void vi.advanceTimersByTime(60_000));
    expect(shown()).toHaveAttribute("src", "/thumb/a");
    expect(document.querySelector(".story-bar-run")).toBeNull();
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(shown()).toHaveAttribute("src", "/thumb/b");
    expect(screen.getAllByTestId("story-slide")).toHaveLength(1);
  });

  it("says so when the memory has nothing to show", async () => {
    api.fetchMemoryItems.mockRejectedValue(new Error("gone"));
    open();
    await ready();
    expect(screen.getByRole("alert")).toHaveTextContent("no photos");
  });
});
