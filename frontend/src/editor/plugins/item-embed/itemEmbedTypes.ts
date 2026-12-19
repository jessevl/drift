/**
 * @file itemEmbedTypes.ts
 * @description The stored props of an item embed: a void block `{ itemId, display }` whose look comes from the item's type (the registry's `Embed` slot), with a card as the fallback. The server reads `props.itemId` to keep the links index (`item_links`).
 * Used by: ItemEmbedView, page-editor's embed block.
 */

export type EmbedDisplay = 'card' | 'preview' | 'inline';

export interface ItemEmbedElementProps {
  nodeType: 'void';
  itemId: string;
  display: EmbedDisplay;
  /** Only on an inline file from a PDF block of an older page (no item behind it): `asset:<sha256>` or an http(s) URL. */
  src?: string;
  name?: string;
  size?: number;
  /** A base embed: the view shown, the height in pixels, and the filter, sorts and hidden fields this block overrides (never written to the base). */
  viewId?: string;
  height?: number;
  overrides?: { filter?: unknown; sorts?: unknown[]; hiddenFields?: string[] };
}
