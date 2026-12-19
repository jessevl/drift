/**
 * @file caretSource.ts
 * @description What the typed pickers (the `@` and `[[` link list, the `#` tag list) need of the page editor: the Slate editor that
 * holds the caret, and the block the caret is in.
 * Used by: setup/useMentionPicker, plugins/editor-ui/useInlineTagPicker, page-editor's text chrome.
 */
import type { Editor, Path } from 'slate';

export interface CaretBlock {
  /** The Slate editor the caret is in. */
  slate: Editor;
  /** The stored id and type of the block the caret is in. */
  blockId: string;
  blockType: string;
  /** The block's path in `slate`. */
  blockPath: Path;
}

/** Reads where the caret is now; null when no block holds it. */
export type CaretSource = () => CaretBlock | null;
