/**
 * @file liveDelete.test.tsx
 * @description Tests the delete prompt of live photos: no prompt without one, the video part joins the list by default, and unchecking the box keeps it.
 * Used by: Vitest.
 */
import { render, screen, fireEvent } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useConfirmStore } from "@frameer/stores/confirmStore";
import { makeItem } from "@/test-utils/items";

const video = makeItem({ id: "v", mime: "video/quicktime", mediaGroup: "live:U" });
vi.mock("@/api/mediaGroupApi", () => ({ fetchMediaGroup: () => Promise.resolve({ group: "live:U", kind: "live", cover: "s", members: [video] }) }));
import { chooseLiveDownload, chooseLiveParts } from "./liveDelete";

const still = makeItem({ id: "s", mime: "image/heic", mediaGroup: "live:U", groupCount: 2 });
const plain = makeItem({ id: "p", mime: "image/jpeg" });

describe("chooseLiveParts", () => {
  beforeEach(() => useConfirmStore.getState().cancel());

  it("does not ask when no live photo is deleted", async () => {
    await expect(chooseLiveParts([plain])).resolves.toEqual([plain]);
    expect(useConfirmStore.getState().isOpen).toBe(false);
  });

  it("deletes the video part too by default", async () => {
    const result = chooseLiveParts([still, plain]);
    expect(useConfirmStore.getState().isOpen).toBe(true);
    render(<>{useConfirmStore.getState().children}</>);
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(true);
    useConfirmStore.getState().confirm();
    expect((await result).map((i) => i.id)).toEqual(["s", "p", "v"]);
  });

  it("keeps the video part when the box is cleared", async () => {
    const result = chooseLiveParts([still]);
    render(<>{useConfirmStore.getState().children}</>);
    fireEvent.click(screen.getByRole("checkbox"));
    useConfirmStore.getState().confirm();
    expect((await result).map((i) => i.id)).toEqual(["s"]);
  });

  it("offers Photo or Photo and video for a download", async () => {
    const result = chooseLiveDownload([still]);
    render(<>{useConfirmStore.getState().children}</>);
    expect((screen.getByRole("radio", { name: "Photo and video" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Photo" }));
    useConfirmStore.getState().confirm();
    expect((await result).map((i) => i.id)).toEqual(["s"]);
  });
});
