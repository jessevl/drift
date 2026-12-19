/**
 * @file AlbumPreview.tsx
 * @description The Preview tab of the side panel for an album: its first photos and the count.
 * Used by: the preview slot of the `album` type.
 */
import { AlbumStrip } from "./AlbumStrip";

export function AlbumPreview({ itemId }: { itemId: string }) {
  return <AlbumStrip itemId={itemId} shown={5} />;
}
