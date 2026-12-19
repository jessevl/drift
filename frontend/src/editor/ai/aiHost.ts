/**
 * @file aiHost.ts
 * @description What the AI menu and panel need of the page's editor: its root element, whether it is read-only, what is chosen (the
 * rewrite target), putting a rewrite, a summary or new blocks in the page, and ending the selection. The page editor gives it
 * (page-editor/aiHost). The AI panel's later parts are optional: an action whose part the host lacks does not show.
 * Used by: AiPagePanel, AiMenuButton, openAiMenu, the AI panel's ways in (menus/), PhoneFormatBar, page-editor.
 */
import type { RewriteTarget } from './rewriteTarget';
import type { AiBlock, AiBlocksWhere } from './menus/storedAiBlocks';

export type { AiBlock, AiBlocksWhere } from './menus/storedAiBlocks';

export interface AiPageHost {
  /** The editor's root element (keys and the selection are looked for inside it). */
  root: () => HTMLElement | null;
  readOnly: () => boolean;
  /** What the menu works on now; `caretBlock` (a phone) falls back to the block at the caret when nothing is chosen. */
  target: (caretBlock: boolean) => RewriteTarget | null;
  stillAsAsked: (target: RewriteTarget) => boolean;
  /** Puts the rewritten texts (one per part) in the page as one step of the history; false when the page changed since. */
  applyRewrite: (target: RewriteTarget, texts: string[]) => boolean;
  /** Adds a summary as a new paragraph below the target; false when its last block is gone. */
  insertSummary: (target: RewriteTarget, text: string) => boolean;
  /** Ends the selection the menu was opened on, so a key that reaches the page while the card is open cannot replace the chosen text. */
  endSelection: () => void;
  /** The editor's own selection across blocks that the browser does not draw (a selection of whole blocks): calls `onChange` when it changes, returns the stop. */
  watchRange?: (onChange: () => void) => () => void;
  /** The element of the first block of that selection, while there is one. */
  rangeStart?: () => HTMLElement | null;

  // The AI panel's ways in and new blocks.
  /** The block menu's block, or every chosen block when it is one of them (whole blocks). */
  handleTarget?: (blockId: string) => RewriteTarget | null;
  /** These blocks, whole (Select blocks on a phone). */
  blocksTarget?: (blockIds: readonly string[]) => RewriteTarget | null;
  /** The text blocks above a "/" line; the target's `lastBlockId` is the line. */
  aboveTarget?: (lineId: string) => RewriteTarget | null;
  /** Empties a "/" line (the "/" and what was typed after it). */
  emptyLine?: (lineId: string) => void;
  /** Writes new blocks as one step: in place of the target's blocks, below them, or on a "/" line (which they replace); false when the target's text changed. */
  insertBlocks?: (target: RewriteTarget, blocks: AiBlock[], where: AiBlocksWhere) => boolean;
}
