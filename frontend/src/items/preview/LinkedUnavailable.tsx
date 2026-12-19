/**
 * @file LinkedUnavailable.tsx
 * @description What a linked file shows when its viewer needs the server to know the file as an item (archive listings, comic pages, slide and document outlines): the file's glyph, one line saying the preview is not available in linked folders yet, and Download from the linked-folder endpoint.
 * Used by: FileViewer.
 */
import { ItemGlyph } from '@/items/ItemGlyph';
import type { Item } from '@/items/types';
import { useFileSource } from './useFileSource';
import { ViewerMessage } from './viewers/shared';
import { linkedUnavailableNoun, type ViewerId } from './viewerIds';

export function LinkedUnavailable({ item, viewer }: { item: Item; viewer: ViewerId }) {
  const state = useFileSource(item);
  return (
    <div data-testid="linked-unavailable" className="flex h-full w-full flex-col items-center justify-center gap-3">
      <ItemGlyph item={item} size="lg" />
      <ViewerMessage source={state.status === 'ready' ? state.source : undefined}>Previews of {linkedUnavailableNoun(viewer)} are not available in linked folders yet.</ViewerMessage>
    </div>
  );
}
