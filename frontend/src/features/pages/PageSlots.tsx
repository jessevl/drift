/**
 * @file PageSlots.tsx
 * @description The page type's Preview and Embed slots as one lazily loaded module for the type registry, which picks the two components by name.
 * Used by: the type registry.
 */
import { PageEmbedCard, PagePreviewBlocks } from './PagePreview';

export function PreviewSlot({ itemId }: { itemId: string }) {
  return <PagePreviewBlocks itemId={itemId} />;
}

export function EmbedSlot({ itemId }: { itemId: string }) {
  return <PageEmbedCard itemId={itemId} />;
}
