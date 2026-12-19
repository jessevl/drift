/**
 * @file AlbumStrip.tsx
 * @description A small strip of an album's first photos with "N photos" and an Open link: the body of the album's embed in a page and of its side-panel preview. Follows the album when its photos change.
 * Used by: AlbumEmbed, AlbumPreview.
 */
import { AppLink } from "@frameer/shell/AppLink";
import { Thumb } from "@/items/children/Thumb";
import { hasThumb } from "@/items/children/thumbSizes";
import { itemHref } from "@/items/hrefs";
import { useItemsStore } from "@/stores/itemsStore";
import { albumName } from "@/items/albums/albumFacts";
import { EmptyState } from "@frameer/components/ui/EmptyState";
import { useAlbumItems } from "./useAlbumItems";
import { useAlbumFigures } from "@/items/albums/useAlbumFigures";
import { countText } from "@/items/albums/albumFacts";

export function AlbumStrip({ itemId, shown }: { itemId: string; shown: number }) {
  const album = useItemsStore((s) => s.byId[itemId]);
  const data = useAlbumItems(itemId, undefined, shown);
  // The strip loads only a few photos; the count is the album's own.
  const figures = useAlbumFigures(album?.workspace, itemId, `${data.items.length}|${data.hasMore}`);
  if (!album) return null;
  if (album.deleted) {
    return (
      <p data-testid="album-strip" className="px-3 py-3 text-sm italic text-[var(--ink-2)]">
        This album is in the Trash.
      </p>
    );
  }
  const photos = data.items.slice(0, shown);
  return (
    <div data-testid="album-strip" className="flex flex-col">
      <div className="flex items-center gap-2 border-b border-[var(--line)] bg-[var(--paper-2)] px-3 py-1.5 text-xs text-[var(--ink-2)]">
        <span>
          {albumName(album)} · {figures ? countText(figures.count, figures.capped) : data.loading ? "…" : countText(photos.length, data.hasMore)}
        </span>
        <span className="flex-1" />
        <AppLink href={itemHref(itemId)} className="rounded font-medium text-[var(--coral-ink)] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          Open
        </AppLink>
      </div>
      {photos.length === 0 ? (
        data.loading ? <p className="px-3 py-3 text-sm text-[var(--ink-2)]">Loading…</p> : <EmptyState kind="photos" size="compact" className="border-0">No photos yet.</EmptyState>
      ) : (
        <ul className="m-0 flex list-none gap-1 overflow-hidden p-1.5">
          {photos.map((photo) => (
            <li key={photo.id} className="relative h-16 min-w-0 flex-1 overflow-hidden rounded-md bg-[var(--paper-3)]">
              {hasThumb(photo) ? <Thumb item={photo} size="s" /> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
