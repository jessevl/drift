/**
 * @file memoriesStore.test.ts
 * @description The memories store: cards load per workspace, a failed load leaves the old cards, and hiding drops the card at once and calls the server.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MemoryCard } from "@/api/memoriesApi";

const api = { fetchMemories: vi.fn(), hideMemory: vi.fn() };
vi.mock("@/api/memoriesApi", () => ({
  fetchMemories: (...a: unknown[]) => api.fetchMemories(...a),
  hideMemory: (...a: unknown[]) => api.hideMemory(...a),
}));

const { useMemoriesStore } = await import("./memoriesStore");

const card = (id: string): MemoryCard => ({
  id,
  kind: "trip",
  kicker: "Trip",
  title: id,
  cover: null,
  itemCount: 12,
  startAt: "",
  endAt: "",
});

beforeEach(() => {
  api.fetchMemories.mockReset();
  api.hideMemory.mockReset().mockResolvedValue(undefined);
  useMemoriesStore.setState({ top: {}, all: {} });
});

describe("memoriesStore", () => {
  it("keeps the top cards and all cards apart, per workspace", async () => {
    api.fetchMemories.mockResolvedValueOnce([card("a")]).mockResolvedValueOnce([card("a"), card("b")]);
    await useMemoriesStore.getState().load("w", false);
    await useMemoriesStore.getState().load("w", true);
    expect(useMemoriesStore.getState().top.w?.map((c) => c.id)).toEqual(["a"]);
    expect(useMemoriesStore.getState().all.w?.map((c) => c.id)).toEqual(["a", "b"]);
    expect(api.fetchMemories).toHaveBeenNthCalledWith(2, "w", true);
  });

  it("leaves the cards as they were when a load fails", async () => {
    api.fetchMemories.mockResolvedValueOnce([card("a")]).mockRejectedValueOnce(new Error("offline"));
    await useMemoriesStore.getState().load("w", false);
    await useMemoriesStore.getState().load("w", false);
    expect(useMemoriesStore.getState().top.w).toHaveLength(1);
  });

  it("drops a hidden card from every list and tells the server", async () => {
    useMemoriesStore.setState({ top: { w: [card("a"), card("b")] }, all: { w: [card("a"), card("b")] } });
    await useMemoriesStore.getState().hide("a");
    expect(useMemoriesStore.getState().top.w?.map((c) => c.id)).toEqual(["b"]);
    expect(useMemoriesStore.getState().all.w?.map((c) => c.id)).toEqual(["b"]);
    expect(api.hideMemory).toHaveBeenCalledWith("a");
  });
});
