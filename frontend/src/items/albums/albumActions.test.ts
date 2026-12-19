/**
 * @file albumActions.test.ts
 * @description Tests where new albums go: into the chosen folder (the album group you are in), else into Photos > Albums, which is found by name (any case) or made on first use; and that album groups are plain folders.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "@/items/types";

const created: Array<Record<string, unknown>> = [];
let existing: Item[] = [];

vi.mock("@/api/itemsApi", () => ({ fetchChildren: vi.fn(async () => ({ items: [], nextCursor: null })) }));
vi.mock("@/api/albumsApi", () => ({ editAlbum: vi.fn() }));
vi.mock("@frameer/components", () => ({ toastError: vi.fn(), useToastStore: { getState: () => ({ addToast: vi.fn() }) } }));
vi.mock("@/stores/albumMembershipStore", () => ({ useAlbumMembershipStore: { getState: () => ({ bump: vi.fn() }) } }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: { getState: () => ({ currentWorkspaceId: "w1" }) } }));
vi.mock("@/stores/itemsStore", () => ({
  useItemsStore: {
    getState: () => ({
      byId: Object.fromEntries(existing.map((item) => [item.id, item])),
      createItem: async (input: Record<string, unknown>) => {
        created.push(input);
        const item = { id: `n${created.length}`, deleted: false, ...input } as unknown as Item;
        existing = [...existing, item];
        return item;
      },
    }),
  },
}));

import { createAlbumGroup, createManualAlbum, createSmartAlbum } from "./albumActions";
import { findFolder } from "./albumsFolder";

const folder = (id: string, name: string, parent: string): Item => ({ id, name, parent, type: "folder", deleted: false }) as unknown as Item;

beforeEach(() => {
  created.length = 0;
  existing = [];
});

describe("findFolder", () => {
  it("matches by name ignoring case, under one parent only", () => {
    const items = [folder("a", "PHOTOS", ""), folder("b", "photos", "x")];
    expect(findFolder(items, "", "Photos")?.id).toBe("a");
    expect(findFolder(items, "x", "Photos")?.id).toBe("b");
    expect(findFolder(items, "y", "Photos")).toBeUndefined();
  });
});

describe("where new albums go", () => {
  it("makes Photos > Albums on first use, then reuses it", async () => {
    const first = await createManualAlbum("Trip");
    expect(created.map((input) => [input.type, input.name, input.parent])).toEqual([
      ["folder", "Photos", ""],
      ["folder", "Albums", "n1"],
      ["album", "Trip", "n2"],
    ]);
    expect(first.id).toBe("n3");
    await createManualAlbum("Garden");
    expect(created).toHaveLength(4);
    expect(created[3]?.parent).toBe("n2");
  });

  it("reuses an existing Photos folder, whatever its case", async () => {
    existing = [folder("p", "photos", "")];
    await createManualAlbum("Trip");
    expect(created.map((input) => [input.name, input.parent])).toEqual([
      ["Albums", "p"],
      ["Trip", "n1"],
    ]);
  });

  it("puts an album in the group it was made in, without touching Photos > Albums", async () => {
    await createManualAlbum("Ghent", "group1");
    await createSmartAlbum("Beach", [{ field: "starred", op: "is", value: true }], "group1");
    expect(created.map((input) => [input.type, input.parent])).toEqual([
      ["album", "group1"],
      ["album", "group1"],
    ]);
  });

  it("makes an album group as a plain folder", async () => {
    await createAlbumGroup("Trips", "albums1");
    expect(created).toEqual([{ type: "folder", name: "Trips", parent: "albums1" }]);
  });

  it("keeps the root place when the caller asks for it", async () => {
    await createManualAlbum("Loose", "");
    expect(created[0]?.parent).toBe("");
  });
});
