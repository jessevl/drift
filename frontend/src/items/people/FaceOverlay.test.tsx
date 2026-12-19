/**
 * @file FaceOverlay.test.tsx
 * @description Tests People in Quick Look: the Info's People section draws no small copy of the photo; hovering or focusing a name outlines that face on Quick Look's photo, placed on the picture's pixels; "Tag someone" draws on the zoomed and panned photo (without panning it) and reports the box as fractions of the photo; Esc stops drawing before Quick Look sees it.
 * Used by: Vitest.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ fetchFaces: vi.fn(), answerFace: vi.fn(), tagFace: vi.fn(), deleteFace: vi.fn(), fetchPeopleSettings: vi.fn(), fetchPeopleList: vi.fn() }));
vi.mock("@/api/facesApi", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/api/facesApi")>()), ...api }));
vi.mock("@frameer/components", async (importOriginal) => ({ ...(await importOriginal<typeof import("@frameer/components")>()), toastSuccess: vi.fn(), toastError: vi.fn() }));
vi.mock("@frameer/shell/AppLink", () => ({
  AppLink: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import type { Face, PeopleSettings } from "@/api/facesApi";
import { ZoomableImage } from "@/items/preview/viewers/ImageViewer";
import { useFaceOverlayStore } from "@/stores/faceOverlayStore";
import { useFacesStore } from "@/stores/facesStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { makeItem } from "@/test-utils/items";
import { FaceOverlay } from "./FaceOverlay";
import { PeopleInPhoto } from "./PeopleInPhoto";

const on: PeopleSettings = { enabled: true, nightOnly: false, paused: false, canManage: false, notice: false, compass: true, progress: { analysed: 1, total: 1 }, purging: false };
const photo = makeItem({ id: "p1", type: "file", name: "IMG_1.jpg", mime: "image/jpeg", thumbs: { m: "abc" }, meta: { width: 1600, height: 1000 } });
const ana: Face = { id: "f1", item: "p1", box: { x: 0.25, y: 0.3, w: 0.125, h: 0.2 }, person: "ana", personName: "Ana", assignedBy: "auto", manual: false, thumb: "" };

// Layout jsdom does not do: a 1000 × 600 viewer at (100, 50) showing a 1600 × 1000 photo fitted as 800 × 500 with no frame.
const BOX = { left: 100, top: 50, width: 1000, height: 600 };
const SIZES: Record<string, [number, number]> = { "img-box": [1000, 600], img: [800, 500] };
const sizeOf = (el: HTMLElement, i: 0 | 1) => SIZES[el.dataset.testid ?? ""]?.[i] ?? 0;
const offsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get(this: HTMLElement) { return sizeOf(this, 0); } });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get(this: HTMLElement) { return sizeOf(this, 1); } });
});
afterAll(() => {
  vi.unstubAllGlobals();
  if (offsetWidth) Object.defineProperty(HTMLElement.prototype, "offsetWidth", offsetWidth);
  if (offsetHeight) Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeight);
});

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  useWorkspaceStore.setState({ currentWorkspaceId: "ws1" });
  useFacesStore.setState({ workspace: "ws1", settings: on, namedCount: 1 });
  useFaceOverlayStore.setState({ overlay: null });
  api.fetchFaces.mockResolvedValue([ana]);
});
afterEach(cleanup);

/** Quick Look in small: its photo with the face overlay, and its Info's People section; Esc reaches `onQuickLookKey` unless taken. */
function QuickLookPhoto({ initialZoom, onQuickLookKey }: { initialZoom: number; onQuickLookKey: () => void }) {
  const [zoom, setZoom] = useState(initialZoom);
  return (
    <div onKeyDown={onQuickLookKey}>
      <ZoomableImage src="/photo.jpg" alt="IMG_1.jpg" zoom={zoom} onZoomChange={setZoom} onError={vi.fn()} testId="img" pictureLayer={(view) => <FaceOverlay itemId="p1" view={view} />} />
      <PeopleInPhoto item={photo} onPhoto />
    </div>
  );
}

async function setup(initialZoom = 1) {
  const onQuickLookKey = vi.fn();
  render(<QuickLookPhoto initialZoom={initialZoom} onQuickLookKey={onQuickLookKey} />);
  const box = screen.getByTestId("img-box");
  box.getBoundingClientRect = () => ({ ...BOX, right: BOX.left + BOX.width, bottom: BOX.top + BOX.height, x: BOX.left, y: BOX.top, toJSON: () => ({}) });
  const img = screen.getByTestId("img");
  Object.defineProperty(img, "naturalWidth", { value: 1600 });
  Object.defineProperty(img, "naturalHeight", { value: 1000 });
  fireEvent.load(img);
  const name = await screen.findByRole("link", { name: "Ana" });
  return { box, img, name, onQuickLookKey };
}

describe("People in Quick Look", () => {
  it("outlines the hovered or focused name's face on the photo itself, with no small copy", async () => {
    const { name } = await setup(2);
    expect(screen.queryByTestId("face-photo")).toBeNull();
    expect(screen.queryByTestId("face-box-focus")).toBeNull();
    // The layer is the picture's pixels (800 × 500, centred), under the picture's own transform.
    const picture = screen.getByTestId("img-picture");
    expect(picture.style.width).toBe("800px");
    expect(picture.style.height).toBe("500px");
    expect(picture.parentElement?.style.transform).toBe(screen.getByTestId("img").style.transform);

    const row = name.closest("li");
    if (!row) throw new Error("no row");
    fireEvent.mouseEnter(row);
    const box = screen.getByTestId("face-box-focus");
    expect(picture.contains(box)).toBe(true);
    expect([box.style.left, box.style.top, box.style.width, box.style.height]).toEqual(["25%", "30%", "12.5%", "20%"]);
    // Its line keeps its width on screen at 2×.
    expect(box.style.borderWidth).toBe("1.25px");

    fireEvent.mouseLeave(screen.getByTestId("quicklook-people"));
    expect(screen.queryByTestId("face-box-focus")).toBeNull();
    fireEvent.focus(name);
    expect(screen.getByTestId("face-box-focus")).toBeInTheDocument();
    fireEvent.blur(name, { relatedTarget: document.body });
    expect(screen.queryByTestId("face-box-focus")).toBeNull();
  });

  it("tags someone with a box drawn on the zoomed, panned photo, which does not pan", async () => {
    api.tagFace.mockResolvedValue({ ...ana, id: "f2", manual: true });
    const { box, img } = await setup(2);
    // Pan by (-100, -50): the 1600 × 1000 picture's centre is at (500, 300), its top left at (-300, -200).
    act(() => void box.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: 100, deltaY: 50 })));
    expect(img.style.transform).toContain("translate(-100px, -50px)");

    fireEvent.click(screen.getByRole("button", { name: "Tag someone" }));
    expect(screen.getByRole("status")).toHaveTextContent("Drag a box around the face on the photo");
    const layer = screen.getByTestId("face-draw-layer");
    expect(layer).toHaveAttribute("data-no-pan");
    // Every box shows while drawing.
    expect(screen.getByTestId("face-box")).toBeInTheDocument();

    // From the photo's (0.25, 0.3) to (0.5, 0.6).
    fireEvent.pointerDown(layer, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerMove(layer, { clientX: 500, clientY: 400, pointerId: 1 });
    expect(screen.getByTestId("face-box-draft")).toBeInTheDocument();
    fireEvent.pointerMove(window, { clientX: 500, clientY: 400, pointerId: 1 });
    fireEvent.pointerUp(layer, { clientX: 500, clientY: 400, pointerId: 1 });
    expect(img.style.transform).toContain("translate(-100px, -50px)");

    // The name is asked; the photo stops drawing meanwhile.
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Cleo" } });
    expect(screen.queryByTestId("face-draw-layer")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.tagFace).toHaveBeenCalledWith("ws1", { item: "p1", box: { x: 0.25, y: 0.3, w: 0.25, h: 0.3 }, name: "Cleo" }));
  });

  it("stops drawing on Esc before Quick Look sees it, and takes the boxes away when the section goes", async () => {
    const { onQuickLookKey } = await setup();
    const tag = screen.getByRole("button", { name: "Tag someone" });
    fireEvent.click(tag);
    expect(screen.getByTestId("face-draw-layer")).toBeInTheDocument();
    fireEvent.keyDown(tag, { key: "Escape" });
    expect(screen.queryByTestId("face-draw-layer")).toBeNull();
    expect(screen.getByRole("button", { name: "Tag someone" })).toHaveAttribute("aria-pressed", "false");
    expect(onQuickLookKey).not.toHaveBeenCalled();
    // Not drawing, Esc is Quick Look's again.
    fireEvent.keyDown(tag, { key: "Escape" });
    expect(onQuickLookKey).toHaveBeenCalledTimes(1);

    cleanup();
    expect(useFaceOverlayStore.getState().overlay).toBeNull();
  });
});
