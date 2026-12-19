/**
 * @file syncFileItem.test.ts
 * @description A restored or saved version reaches every screen at once: Quick Look's copy, the Photos timeline's patch, and the server's row replaces the optimistic one.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeItem } from "@/test-utils/items";
import type { FileVersion } from "@/api/versionsApi";
import { usePhotosContextStore } from "@/stores/photosContextStore";
import { useQuickLookStore } from "@/stores/quickLookStore";

const fetchItem = vi.fn();
vi.mock("@/api/itemsApi", () => ({
  fetchItem: (...a: unknown[]) => fetchItem(...a),
}));
import { versionsChanged, withCurrentVersion } from "./syncFileItem";

const version = (id: string, over: Partial<FileVersion> = {}): FileVersion => ({
  id,
  created: "2026-01-01 10:00:00.000Z",
  size: 100,
  mime: "image/jpeg",
  label: "",
  createdBy: "u",
  createdByName: "Ines",
  sha: id,
  current: false,
  ...over,
});

describe("syncFileItem", () => {
  beforeEach(() => {
    fetchItem.mockReset();
    useQuickLookStore.setState({ items: [], index: 0 });
    usePhotosContextStore.setState({ origin: null, patched: null });
  });

  it("takes the current version, size and type from the list", () => {
    const item = makeItem({
      id: "p1",
      currentVersion: "v1",
      size: 10,
      mime: "image/png",
    });
    const next = withCurrentVersion(item, [
      version("v2", { current: true, size: 555, mime: "image/jpeg" }),
      version("v1"),
    ]);
    expect(next).toMatchObject({
      currentVersion: "v2",
      size: 555,
      mime: "image/jpeg",
    });
  });

  it("shows the restored version in Quick Look and the timeline at once, then the server row", async () => {
    const item = makeItem({ id: "p1", currentVersion: "v1", size: 10 });
    useQuickLookStore.setState({ items: [item], index: 0 });
    usePhotosContextStore.setState({ origin: { items: [item] } });
    fetchItem.mockResolvedValue({
      ...item,
      currentVersion: "v3",
      size: 777,
      thumbs: { m: "/new" },
    });
    versionsChanged("p1", [
      version("v3", { current: true, size: 777 }),
      version("v1"),
    ]);
    expect(useQuickLookStore.getState().items[0]).toMatchObject({
      currentVersion: "v3",
      size: 777,
    });
    expect(usePhotosContextStore.getState().patched?.item.currentVersion).toBe(
      "v3",
    );
    expect(
      usePhotosContextStore.getState().origin?.items[0]?.currentVersion,
    ).toBe("v3");
    await vi.waitFor(() =>
      expect(useQuickLookStore.getState().items[0]?.thumbs).toEqual({
        m: "/new",
      }),
    );
  });

  it("drops a server row that belongs to an older version", async () => {
    const item = makeItem({ id: "p1", currentVersion: "v1" });
    useQuickLookStore.setState({ items: [item], index: 0 });
    fetchItem.mockResolvedValue({ ...item, currentVersion: "v1", size: 1 });
    versionsChanged("p1", [
      version("v3", { current: true, size: 777 }),
      version("v1"),
    ]);
    await Promise.resolve();
    await Promise.resolve();
    expect(useQuickLookStore.getState().items[0]).toMatchObject({
      currentVersion: "v3",
      size: 777,
    });
  });
});
