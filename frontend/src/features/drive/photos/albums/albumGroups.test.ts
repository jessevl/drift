/**
 * @file albumGroups.test.ts
 * @description Tests the levels of the Albums page: the top level (groups of Photos > Albums plus albums outside any group), a group with its trail, and a group nested in a group.
 * Used by: Vitest.
 */
import { describe, expect, it } from "vitest";
import type { Item } from "@/items/types";
import { albumLevel, groupHref } from "./albumGroups";

const make = (id: string, type: "folder" | "album", name: string, parent: string): Item =>
  ({ id, type, name: type === "album" ? `${name}.dalbum` : name, parent, deleted: false }) as unknown as Item;

const items = [
  make("photos", "folder", "Photos", ""),
  make("albums", "folder", "Albums", "photos"),
  make("trips", "folder", "Trips", "albums"),
  make("pt", "folder", "Portugal", "trips"),
  make("a1", "album", "Garden", "albums"),
  make("a2", "album", "Ghent", "trips"),
  make("a3", "album", "Algarve", "pt"),
  make("a4", "album", "Loose", ""),
];

describe("albumLevel", () => {
  it("lists the groups of Photos > Albums and every album outside a group", () => {
    const level = albumLevel(items, undefined);
    expect(level.groups.map((g) => g.name)).toEqual(["Trips"]);
    expect(level.albums.map((a) => a.id)).toEqual(["a1", "a4"]);
    expect(level.trail).toEqual([]);
  });

  it("opens a group with its own albums, subgroups and trail", () => {
    const level = albumLevel(items, "trips");
    expect(level.groups.map((g) => g.id)).toEqual(["pt"]);
    expect(level.albums.map((a) => a.id)).toEqual(["a2"]);
    expect(level.trail.map((g) => g.id)).toEqual(["trips"]);
  });

  it("keeps the whole trail of a nested group", () => {
    expect(albumLevel(items, "pt").trail.map((g) => g.id)).toEqual(["trips", "pt"]);
    expect(albumLevel(items, "pt").albums.map((a) => a.id)).toEqual(["a3"]);
  });

  it("builds the link of a group", () => {
    expect(groupHref("trips")).toBe("/drive/photos/albums?group=trips");
  });
});
