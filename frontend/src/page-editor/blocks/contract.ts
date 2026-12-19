/**
 * @file contract.ts
 * @description What a block type module declares (the contract is described in full in `blocks/index.ts`): its stored type and
 * element, whether it is text or void, how it draws, the keys where it differs from a paragraph, the markdown shortcuts that make
 * a paragraph one, its slash-menu entry, and how it converts to and from the stored value when that is not 1:1.
 * Types only, so block modules depend on nothing in the kernel but these and the node shapes (`../types`).
 * Used by: every module in page-editor/blocks, the kernel (withBlocks, commands, render, adapter).
 */
import type { ComponentType } from 'react';
import type { Descendant, Editor, NodeEntry, Path } from 'slate';
import type { ReactEditor, RenderElementProps } from 'slate-react';
import type { BlockElement, ContentElement } from '../types';

/** The slash menu's data for a block (the menu UI comes later). The groups and words are those of Drift's menu (editor/plugins/shared/menu/actionMenuData). */
export interface SlashEntry {
  title: string;
  description: string;
  group: 'Text' | 'Lists' | 'Blocks' | 'Media' | 'Embeds';
  /** An icon key: `line:<name>` for a Drift line icon, `mono:<label>` for a mono label (H1, 1.), else a named Frameer icon (`quote`, `minus`). */
  icon: string;
  /** The markdown shortcut the menu shows next to the entry. */
  shortcut?: string;
  /** Other words the menu matches ("h2" finds Heading 2). */
  aliases: readonly string[];
  /**
   * What choosing the entry does, when it is more than making the block of this type (an entry that opens a picker or a file
   * chooser first: an embed, a database, a picture). Without it the menu calls `insertDefault`. The menu closes before `run` is
   * called; services a picker needs (the item picker, uploads) are the block module's own concern, not the menu's.
   */
  run?: (ctx: SlashRunContext) => void | Promise<void>;
  /**
   * Whether the entry is offered now (a new whiteboard needs the whiteboard type's view; "Columns" is not offered inside a column), in
   * the block the menu was opened in when there is one; offered when absent.
   */
  available?: (at?: SlashAt) => boolean;
}

/** The block the slash menu was opened in. */
export interface SlashAt {
  editor: Editor;
  blockId: string;
}

/** What a slash entry's `run` gets: the editor and the block the menu was opened in (its `/query` text already removed). */
export interface SlashRunContext {
  editor: Editor;
  /** The block's top-level path (`[index]`). */
  path: Path;
  /** Does what the menu does for an entry without `run`: turns an empty text block into this type, or puts a fresh block of it there. */
  insertDefault: () => void;
}

/** What a key hook gets: the block at the caret and the kernel's block commands. */
export interface KeyContext {
  editor: Editor;
  block: BlockElement;
  /** The block's top-level path (`[index]`). */
  path: Path;
  /** The block's text, trimmed. */
  text: string;
  /** The caret is at the start (end) of the block's text. Both are true in an empty block. */
  atStart: boolean;
  atEnd: boolean;
  /** Makes this block a text block of another type, keeping its text and id. */
  setType: (blockType: string, props?: Record<string, unknown>) => void;
  /** Sets this block's depth (clamped to 0..MAX_DEPTH). */
  setDepth: (depth: number) => void;
  /** Moves the caret out of this block: into the paragraph after it when that one is empty, else into a new paragraph after it. */
  leave: () => void;
}

/**
 * Key behaviour where a block differs from a paragraph. Each hook returns true when it handled the key; false (or no hook) lets
 * the kernel do the paragraph's behaviour. All run on a collapsed caret, inside the kernel's Slate overrides.
 */
export interface BlockKeys {
  /** Enter. The kernel's default splits the block (a new id for the second half). */
  enter?: (ctx: KeyContext) => boolean;
  /** After the kernel split this block at the caret, with the context of the new second half (its `atEnd` and `atStart` say where in the
   * original line the split was: both true when Enter was pressed at its end). A heading makes it a paragraph; a to-do unchecks it. */
  afterSplit?: (next: KeyContext) => void;
  /** Shift+Enter. The kernel's default is a line break (`\n`) inside the block. */
  softBreak?: (ctx: KeyContext) => boolean;
  /** Backspace at the start of the block. The kernel's default joins the block to the one above (its type and depth go). */
  backspaceAtStart?: (ctx: KeyContext) => boolean;
  /** Tab (`outdent` for Shift+Tab) on each selected block. The kernel's default leaves the key to the page. */
  tab?: (ctx: KeyContext, outdent: boolean) => boolean;
  /** ArrowDown with the caret at the very end of the block (a code block leaves itself). The kernel's default is the browser's. */
  arrowDownAtEnd?: (ctx: KeyContext) => boolean;
  /**
   * Any key pressed with the caret in the block, read ahead of the page's own keys (a table's arrows between rows, its Mod+Enter
   * row keys, its two-step select-all). Only navigation and shortcut keys belong here: a phone's keyboard sends letters, Enter and
   * Backspace as input, not as keys. The selection may be expanded.
   */
  keydown?: (ctx: KeyContext, event: KeyboardEvent) => boolean;
}

/** Markdown shortcuts that turn a paragraph into this block. */
export interface BlockShortcuts {
  /** Matched against the block's text when Space is typed with the caret at its end (as Drift: only at the end of what was typed so far); the match is removed. */
  space?: RegExp;
  /** The block types the Space shortcut applies in (default: Paragraph only; a to-do also from a bulleted item, `- [ ] `). */
  spaceFrom?: readonly string[];
  /**
   * Words that make a block this type when Space is typed right after one at the start of a line, with the caret anywhere in it:
   * the word goes, the rest of the line stays (`# ` at the start of "Hello"
   * makes Heading 1 "Hello", also in a list item or another heading). See `wordShortcuts.ts`.
   */
  words?: readonly string[];
  /** No shortcut applies inside this block: what is typed in it is kept as it is (code, where `# ` starts a comment). */
  literal?: boolean;
  /** Matched against the paragraph's whole (trimmed) text when Enter is pressed. */
  enter?: RegExp;
  /** The new element's props from an Enter match (a code fence's language). */
  propsOf?: (match: RegExpExecArray) => Record<string, unknown>;
}

/**
 * What a block type adds to the clipboard. The paste reads text blocks, lists, dividers, code, pictures and tables itself
 * (page-editor/text/clipboard); a type gives this when it reads other HTML elements, or writes its own HTML in a copy.
 */
export interface BlockClipboard {
  /** HTML element names (`TABLE`) this type reads from pasted HTML; asked before the paste's own reading. */
  nodeNames?: readonly string[];
  /** The stored value for a pasted element, or null to leave it to the paste. */
  parse?: (el: HTMLElement) => unknown[] | null;
  /** The block's HTML in a copy. */
  serialize?: (value: readonly unknown[], meta: { depth: number; align?: string }) => string;
}

/** Files a block type takes from a paste or a drop (pictures): which ones, and how it puts them in the page. */
export interface BlockFiles {
  accepts: (file: File) => boolean;
  /** Puts the files in as blocks of this type at the caret (under the block at `path`, or in place of it when it is an empty line). */
  insert: (ctx: { editor: Editor; path: Path; files: File[] }) => void | Promise<void>;
}

interface BaseDef {
  /** The stored block type (`Paragraph`, `HeadingOne`, `Divider`). Unique in the registry. */
  type: string;
  /** The element type the block's value holds (`paragraph`, `heading-one`, `divider`). Unique among text blocks. */
  element: string;
  keys?: BlockKeys;
  shortcuts?: BlockShortcuts;
  /** The slash menu's entry, or entries when the type is made in several ways (each with its own `run`). */
  slash?: SlashEntry | readonly SlashEntry[];
  clipboard?: BlockClipboard;
  files?: BlockFiles;
  /**
   * Overrides of the editor's own methods the type needs (a table: Backspace that never merges cells, a paste over a range of cells).
   * Applied once to every page editor, over the kernel's and the text layer's, so they decide first and hand everything else on.
   */
  extend?: (editor: Editor & ReactEditor) => void;
}

/** The props `Render` of a text block gets: Slate's element props, the element as the kernel's content shape. */
export type TextRenderProps = RenderElementProps & { element: ContentElement };

/** A block edited as text: its value is one element of `element`, holding text and links (or what `fromStored` makes of it). */
export interface TextBlockDef extends BaseDef {
  kind: 'text';
  /** The props a fresh element starts with (what Yoopta's plugin writes). */
  defaultProps: () => Record<string, unknown>;
  /** Draws the block's element (the wrapper around it is the kernel's). */
  Render: ComponentType<TextRenderProps>;
  /** Enter at the start of a non-empty line opens an empty line above of this same type and depth (list items), not a paragraph. */
  continues?: boolean;
  /** Numbered: the block counts at its depth (the CSS counters the wrapper sets); any other block restarts the count. */
  counts?: boolean;
  /** The AI menu may rewrite its text (not code). */
  rewritable?: boolean;
  /** Its level in the page's outline. */
  outlineLevel?: 1 | 2 | 3;
  /** The Slate children for a stored value, or null when the value is not one this kernel can edit (the block stays void). Default: the value as it is, when it is the one element of `element` holding text and links. */
  fromStored?: (value: readonly unknown[]) => Descendant[] | null;
  /** The stored value for the Slate children. Default: the children as they are. */
  toStored?: (children: Descendant[]) => unknown[];
}

/** The props `Render` of a void block gets: the block, drawn inside the kernel's non-editable shell. */
export interface VoidRenderProps {
  block: BlockElement;
  selected: boolean;
}

/** A block the caret steps over as a whole: its stored value is kept untouched in the wrapper's `value`. */
export interface VoidBlockDef extends BaseDef {
  kind: 'void';
  /** The stored value of a fresh block. */
  emptyValue: () => unknown[];
  Render: ComponentType<VoidRenderProps>;
}

/**
 * A block whose value is one element holding elements, the innermost of which hold text: a table (`table` → `table-row` →
 * `table-data-cell`). The caret edits the text inside the innermost elements; the shape around them is the type's own. The value is
 * the Slate children as they are (the stored shape is the Slate shape, so a change to one cell changes that cell's row alone), the
 * kernel's one-element text rule does not apply (`normalize` keeps the shape instead), and Turn into, the AI menu and the Markdown
 * shortcuts leave it alone. Its keys come from `keys` (Enter, Tab, Shift+Enter, `keydown`) and `extend`.
 */
export interface NestedBlockDef extends BaseDef {
  kind: 'nested';
  /** The stored value of a fresh block. */
  emptyValue: () => unknown[];
  /** The Slate children for a stored value, or null when the value is not one this type can edit (the block stays void). */
  fromStored: (value: readonly unknown[]) => Descendant[] | null;
  /** Draws each element type of the value (the wrapper around them is the kernel's). */
  elements: Readonly<Record<string, ComponentType<TextRenderProps>>>;
  /** Keeps the block's shape: called for the block's wrapper and every element inside it; true when it changed something. */
  normalize?: (editor: Editor, entry: NodeEntry) => boolean;
}

export type BlockTypeDef = TextBlockDef | VoidBlockDef | NestedBlockDef;
