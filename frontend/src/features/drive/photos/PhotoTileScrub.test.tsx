/**
 * @file PhotoTileScrub.test.tsx
 * @description Tests hover scrubbing of a video tile: nothing is mounted before the pointer arrives, the pointer maps to one frame of the strip with its time, the fallback seeks a metadata video, reduced motion turns it off, and a live photo plays instead of scrubbing.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeItem } from "@/test-utils/items";
import type { Item } from "@/items/types";

let reduced = false;
vi.mock("@frameer/hooks/useMobileDetection", () => ({ usePrefersReducedMotion: () => reduced }));
vi.mock("@frameer/shell/AppLink", () => ({
  AppLink: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/items/children/Thumb", () => ({ Thumb: () => <img alt="" /> }));
vi.mock("@/items/ui/useItemMenuHandlers", () => ({ useItemMenuHandlers: () => ({ onContextMenu: () => undefined, onClickCapture: () => undefined, onTouchStart: () => undefined }) }));
vi.mock("./LiveClip", () => ({ LiveClip: () => <video data-testid="live-clip" /> }));
vi.mock("@/items/video/useVideoStripBackfill", () => ({ useVideoStripBackfill: () => undefined }));
vi.mock("@/items/preview/useFileSource", () => ({
  useFileSource: () => ({ status: "ready", source: { url: "/api/blobs/abc?t=tok&name=clip.mp4", sha: "abc" } }),
}));
import { PhotoTile } from "./PhotoTile";

/** jsdom loads no images: the strip reports itself as 16 frames of 200 x 150, the tile's own shape. */
class FakeImage {
  onload: (() => void) | null = null;
  naturalWidth = 16 * 200;
  naturalHeight = 150;
  set src(_url: string) {
    this.onload?.();
  }
}

const tile = (item: Item) =>
  render(<PhotoTile item={item} width={200} height={150} selected={false} selecting={false} starred={false} tabStop onOpen={() => undefined} onSelect={() => undefined} />);

const video = (meta: unknown) => makeItem({ id: "v", name: "clip.mp4", mime: "video/mp4", thumbs: { s: "x" }, meta });

describe("video scrubbing", () => {
  beforeEach(() => {
    reduced = false;
    vi.stubGlobal("Image", FakeImage);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 200, height: 150, right: 200, bottom: 150, x: 0, y: 0, toJSON: () => ({}) });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("mounts nothing until the pointer arrives, then slides the strip with the pointer", () => {
    tile(video({ duration: 16, strip: { frames: 16, duration: 16 } }));
    expect(screen.queryByTestId("video-scrub")).toBeNull();
    const cell = screen.getByTestId("photo-tile");
    fireEvent.pointerEnter(cell, { pointerType: "mouse", clientX: 100 });
    const strip = screen.getByTestId("scrub-strip");
    expect(strip.style.backgroundImage).toContain("&v=strip");
    expect(strip.style.backgroundSize).toBe("3200px 150px");
    expect(strip.style.backgroundPosition).toBe("-1600px 0px");
    expect(screen.getByTestId("video-scrub").textContent).toContain("0:08");
    fireEvent.pointerMove(cell, { pointerType: "mouse", clientX: 199 });
    expect(screen.getByTestId("scrub-strip").style.backgroundPosition).toBe("-3000px 0px");
    fireEvent.pointerLeave(cell, { pointerType: "mouse" });
    expect(screen.queryByTestId("video-scrub")).toBeNull();
  });

  it("seeks a metadata-only video while there is no strip", () => {
    vi.useFakeTimers();
    tile(video({ duration: 60 }));
    fireEvent.pointerEnter(screen.getByTestId("photo-tile"), { pointerType: "mouse", clientX: 100 });
    const element = document.querySelector("video") as HTMLVideoElement;
    expect(element.getAttribute("preload")).toBe("metadata");
    fireEvent.pointerLeave(screen.getByTestId("photo-tile"), { pointerType: "mouse" });
    expect(document.querySelector("video")).toBeNull();
    vi.useRealTimers();
  });

  it("scrubs on touch only after a hold", () => {
    vi.useFakeTimers();
    tile(video({ strip: { frames: 4, duration: 8 } }));
    const cell = screen.getByTestId("photo-tile");
    fireEvent.pointerDown(cell, { pointerType: "touch", clientX: 20 });
    fireEvent.pointerMove(cell, { pointerType: "touch", clientX: 60 });
    expect(screen.queryByTestId("video-scrub")).toBeNull();
    act(() => void vi.advanceTimersByTime(400));
    expect(screen.getByTestId("video-scrub")).toBeTruthy();
    fireEvent.pointerMove(cell, { pointerType: "touch", clientX: 190 });
    // The sprite is 3200 px wide, so 4 frames are 800 x 150 each: cropped to the tile's middle, the last sits at -2700 px.
    expect(screen.getByTestId("scrub-strip").style.backgroundPosition).toBe("-2700px 0px");
    vi.useRealTimers();
  });

  it("does nothing with reduced motion", () => {
    reduced = true;
    tile(video({ strip: { frames: 4, duration: 8 } }));
    fireEvent.pointerEnter(screen.getByTestId("photo-tile"), { pointerType: "mouse", clientX: 100 });
    expect(screen.queryByTestId("video-scrub")).toBeNull();
  });

  it("leaves live photos to their own playback", () => {
    tile(makeItem({ id: "l", mime: "image/heic", mediaGroup: "live:U", groupCount: 2 }));
    fireEvent.pointerEnter(screen.getByTestId("photo-tile"), { pointerType: "mouse", clientX: 100 });
    expect(screen.queryByTestId("video-scrub")).toBeNull();
  });
});
