/**
 * @file albumGroups.ts
 * @description What the Albums page shows at one level: the album groups (folders under Photos > Albums, nested as deep as people like) and the albums in them. The top level lists the groups of Photos > Albums and every album that is not inside a group, wherever it lives, so no album disappears from the page; a group lists its own folders and albums, with the trail back up.
 * Used by: AlbumsPage.
 */
import { knownAlbumsFolder } from "@/items/albums/albumsFolder";
import { albumName } from "@/items/albums/albumFacts";
import type { Item } from "@/items/types";
import { ALBUMS_HREF } from "@/lib/photosZoom";

export interface AlbumLevel {
  groups: Item[];
  albums: Item[];
  /** The groups from the top level down to the open one; empty at the top. */
  trail: Item[];
}

export function groupHref(id: string): string {
  return `${ALBUMS_HREF}?group=${id}`;
}

const byName = (a: Item, b: Item) => albumName(a).localeCompare(albumName(b), undefined, { sensitivity: "base" });

export function albumLevel(items: readonly Item[], group: string | undefined): AlbumLevel {
  const live = items.filter((item) => !item.deleted);
  const folders = live.filter((item) => item.type === "folder");
  const albums = live.filter((item) => item.type === "album");
  const home = knownAlbumsFolder(live);
  const open = group ? folders.find((folder) => folder.id === group) : undefined;
  if (open) {
    const trail: Item[] = [open];
    const byId = new Map(folders.map((folder) => [folder.id, folder]));
    for (let up = byId.get(open.parent); up && up.id !== home?.id && trail.length < 32; up = byId.get(up.parent)) trail.unshift(up);
    return {
      groups: folders.filter((folder) => folder.parent === open.id).sort(byName),
      albums: albums.filter((album) => album.parent === open.id).sort(byName),
      trail,
    };
  }
  const top = home ? folders.filter((folder) => folder.parent === home.id) : [];
  const inGroups = new Set(top.map((folder) => folder.id));
  for (let grew = true; grew; ) {
    grew = false;
    for (const folder of folders) {
      if (!inGroups.has(folder.id) && inGroups.has(folder.parent)) {
        inGroups.add(folder.id);
        grew = true;
      }
    }
  }
  return { groups: top.sort(byName), albums: albums.filter((album) => !inGroups.has(album.parent)).sort(byName), trail: [] };
}
