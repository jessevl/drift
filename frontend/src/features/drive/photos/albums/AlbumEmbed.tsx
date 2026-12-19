/**
 * @file AlbumEmbed.tsx
 * @description The embed slot of an album: a justified strip of its first eight photos with "N photos", so an album can sit in a page through ItemEmbed.
 * Used by: the embed slot of the `album` type.
 */
import { AlbumStrip } from "./AlbumStrip";

export function AlbumEmbed({ itemId }: { itemId: string }) {
  return <AlbumStrip itemId={itemId} shown={8} />;
}
