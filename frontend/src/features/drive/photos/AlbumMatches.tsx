/**
 * @file AlbumMatches.tsx
 * @description The albums whose name matches what Photos' search has typed, as a row above the photo results ("Kids · 12 photos"); a tap opens the album. The match is on the name only, every word of the query, a plural or not ("kids" finds "Kid"), the same way the palette finds an album. The counts come from the one albums call, asked only when a name matches.
 * Used by: PhotosView.
 */
import { useEffect, useMemo, useState } from "react";
import { fetchAlbumCounts, type AlbumCount } from "@/api/albumsApi";
import { AppLink } from "@frameer/shell/AppLink";
import { Images } from "@/items/icons/lucide";
import { Thumb } from "@/items/children/Thumb";
import { hasThumb } from "@/items/children/thumbSizes";
import { albumName, countText } from "@/items/albums/albumFacts";
import { itemHref } from "@/items/hrefs";
import { useItemsStore } from "@/stores/itemsStore";
import { warmAlbum } from "@/items/albums/albumWarm";
import { matchAlbums } from "./albums/albumLists";

export function AlbumMatches({
  workspace,
  query,
}: {
  workspace: string | null;
  query: string;
}) {
  const byId = useItemsStore((s) => s.byId);
  const matches = useMemo(
    () =>
      matchAlbums(
        Object.values(byId).filter(
          (item) => item.type === "album" && !item.deleted,
        ),
        query,
      ),
    [byId, query],
  );
  const [counts, setCounts] = useState<Record<string, AlbumCount>>({});
  const wanted = matches.length > 0;
  useEffect(() => {
    if (!wanted || !workspace) return;
    let live = true;
    fetchAlbumCounts(workspace).then(
      (next) => live && setCounts(next),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [wanted, workspace]);
  if (!wanted) return null;
  return (
    <ul
      data-testid="photos-search-albums"
      aria-label="Albums"
      className="m-0 flex list-none flex-wrap gap-2 p-0"
    >
      {matches.map((album) => {
        const info = counts[album.id];
        const cover = info?.cover ?? null;
        return (
          <li key={album.id}>
            <AppLink
              href={itemHref(album.id)}
              onPointerEnter={() => warmAlbum(album.id)}
              onPointerDown={() => warmAlbum(album.id)}
              data-testid="photos-search-album"
              className="flex h-12 items-center gap-2.5 rounded-full border border-[var(--line-2)] bg-[var(--paper)] py-1 pl-1 pr-4 text-[var(--ink)] no-underline outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            >
              <span className="relative flex h-10 w-10 flex-none items-center justify-center overflow-hidden rounded-full bg-[var(--paper-3)] text-[var(--ink-3)]">
                {cover && hasThumb(cover) ? (
                  <Thumb item={cover} size="s" />
                ) : (
                  <Images className="h-5 w-5" aria-hidden="true" />
                )}
              </span>
              <span className="min-w-0 truncate text-sm font-semibold">
                {albumName(album)}
              </span>
              <span className="text-[12.5px] text-[var(--ink-2)]">
                {info ? `· ${countText(info.count, info.capped)}` : ""}
              </span>
            </AppLink>
          </li>
        );
      })}
    </ul>
  );
}
