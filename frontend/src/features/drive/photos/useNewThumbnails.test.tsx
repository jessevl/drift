/**
 * @file useNewThumbnails.test.tsx
 * @description Tests that photos on screen get their picture while the server makes thumbnails, that the asking stops when none are left, and that an upload that ends reloads the timeline.
 * Used by: Vitest.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeItem } from "@/test-utils/items";

const api = vi.hoisted(() => ({ pending: vi.fn(), items: vi.fn() }));
vi.mock("@/api/thumbnailsApi", () => ({ fetchPendingThumbnails: api.pending }));
vi.mock("@/api/itemsApi", async (original) => ({ ...(await original<object>()), fetchItemsByIds: api.items }));

const { useNewThumbnails } = await import("./useNewThumbnails");
const { useUploadStore } = await import("@/stores/uploadStore");
const { usePhotosContextStore } = await import("@/stores/photosContextStore");

const photo = (id: string, thumbs: Record<string, string> | null) => makeItem({ id, type: "file", name: `${id}.jpg`, mime: "image/jpeg", thumbs });
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  api.pending.mockReset();
  api.items.mockReset().mockResolvedValue([]);
  useUploadStore.getState().reset();
});
afterEach(() => vi.useRealTimers());

it("fills in what is on screen as it is made, and stops asking when nothing is left", async () => {
  const patch = vi.fn();
  api.pending.mockResolvedValueOnce(40).mockResolvedValueOnce(12).mockResolvedValue(0);
  api.items.mockResolvedValueOnce([photo("a", null)]).mockResolvedValue([photo("a", { s: "x" })]);
  const { result } = renderHook(() => useNewThumbnails("w1", [photo("a", null), photo("b", { s: "y" })], patch));
  await pass();
  expect(result.current).toBe(40);
  expect(api.items).toHaveBeenCalledWith(["a"]); // b has its picture
  expect(patch).not.toHaveBeenCalled();

  await pass(5000);
  expect(result.current).toBe(12);
  expect(patch).toHaveBeenCalledWith(expect.objectContaining({ id: "a", thumbs: { s: "x" } }));

  await pass(5000);
  expect(result.current).toBe(0);
  await pass(60_000);
  expect(api.pending).toHaveBeenCalledTimes(3);
});

it("loads the timeline again when an upload has ended", async () => {
  api.pending.mockResolvedValue(0);
  const changed = vi.spyOn(usePhotosContextStore.getState(), "changed").mockImplementation(() => undefined);
  renderHook(() => useNewThumbnails("w1", [], vi.fn()));
  const task = { id: "t", workspace: "w1", name: "a.jpg", rootParent: "", dir: "", parent: "", size: 1, mime: "", mode: "batch", conflict: "ask", status: "uploading", sent: 0 } as const;
  act(() => useUploadStore.getState().add([task]));
  await pass(5000);
  expect(changed).not.toHaveBeenCalled();
  act(() => useUploadStore.getState().patch({ t: { status: "done" } }));
  expect(changed).toHaveBeenCalledTimes(1);
});
