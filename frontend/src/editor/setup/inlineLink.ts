/**
 * @file inlineLink.ts
 * @description The inline link to an item: a `link` element with the url `/i/<id>`, which the server's links index reads too.
 * Used by: setup/useMentionPicker, plugins/editor-ui/useLinkCard, page-editor's links and text chrome.
 */
import type { Point } from 'slate';

/** Where the `@` was typed: the block and the caret in it. */
export interface InlineAnchor {
  blockId: string;
  point: Point;
}

/** Whether the url is one of an inline item link (`/i/<id>`), and for which item. */
export function itemIdOfInlineUrl(url: string): string | null {
  const match = /^\/i\/([a-z0-9]{15})$/.exec(url);
  return match?.[1] ?? null;
}
