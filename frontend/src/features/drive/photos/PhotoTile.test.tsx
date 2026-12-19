/**
 * @file PhotoTile.test.tsx
 * @description Tests the live photo and burst parts of a tile: the LIVE badge, the stacked "Burst · 12" tile, playback on hover that never starts with reduced motion, and the accessible names.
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
import { PhotoTile } from "./PhotoTile";

const tile = (item: Item) =>
  render(<PhotoTile item={item} width={200} height={150} selected={false} selecting={false} starred={false} tabStop onOpen={() => undefined} onSelect={() => undefined} />);

describe("PhotoTile live photos and bursts", () => {
  beforeEach(() => {
    reduced = false;
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("makes the select button a 44 px hit box on a phone around its 22 px circle", () => {
    tile(makeItem({ id: "a", name: "IMG_1.HEIC", mime: "image/heic" }));
    const button = screen.getByRole("button", { name: "Select IMG_1.HEIC" });
    expect(button.className).toContain("max-md:h-11");
    expect(button.className).toContain("max-md:w-11");
    expect(button.firstElementChild?.className).toContain("h-[22px]");
  });

  it("shows the LIVE badge and plays after the pointer rests on the tile", () => {
    tile(makeItem({ id: "a", name: "IMG_1.HEIC", mime: "image/heic", mediaGroup: "live:U", groupCount: 2 }));
    expect(screen.getByTestId("live-badge").textContent).toBe("LIVE");
    expect(screen.getByRole("link", { name: "IMG_1.HEIC, Live Photo" })).toBeTruthy();
    expect(screen.queryByTestId("live-clip")).toBeNull();
    fireEvent.pointerEnter(screen.getByTestId("photo-tile"), { pointerType: "mouse" });
    act(() => void vi.advanceTimersByTime(400));
    expect(screen.getByTestId("live-clip")).toBeTruthy();
    fireEvent.pointerLeave(screen.getByTestId("photo-tile"), { pointerType: "mouse" });
    expect(screen.queryByTestId("live-clip")).toBeNull();
  });

  it("plays on a held touch", () => {
    tile(makeItem({ id: "a", mime: "image/jpeg", meta: { motion: { offset: 5, length: 9 } } }));
    fireEvent.pointerDown(screen.getByTestId("photo-tile"), { pointerType: "touch" });
    act(() => void vi.advanceTimersByTime(300));
    expect(screen.getByTestId("live-clip")).toBeTruthy();
  });

  it("keeps the badge but never plays with reduced motion", () => {
    reduced = true;
    tile(makeItem({ id: "a", mime: "image/heic", mediaGroup: "live:U", groupCount: 2 }));
    fireEvent.pointerEnter(screen.getByTestId("photo-tile"), { pointerType: "mouse" });
    fireEvent.pointerDown(screen.getByTestId("photo-tile"), { pointerType: "touch" });
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.getByTestId("live-badge")).toBeTruthy();
    expect(screen.queryByTestId("live-clip")).toBeNull();
  });

  it("draws a burst as a stack with its count", () => {
    tile(makeItem({ id: "b", name: "f1.jpg", mime: "image/jpeg", mediaGroup: "burst:B", groupCount: 12 }));
    expect(screen.getByTestId("burst-badge").textContent).toBe("Burst · 12");
    expect(screen.getByRole("link", { name: "f1.jpg, burst of 12 photos" })).toBeTruthy();
    expect(screen.queryByTestId("live-badge")).toBeNull();
  });

  it("a plain photo has neither", () => {
    tile(makeItem({ id: "p", mime: "image/jpeg" }));
    expect(screen.queryByTestId("live-badge")).toBeNull();
    expect(screen.queryByTestId("burst-badge")).toBeNull();
  });
});
