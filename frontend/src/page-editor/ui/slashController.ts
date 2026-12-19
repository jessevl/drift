/**
 * @file slashController.ts
 * @description The slash menu's state for one editor, outside React so that the keys and Enter read it at once: a "/" typed at the
 * start of a line or after a space opens it, the text from the "/" to the caret is the query, and it closes when the "/" goes, the
 * caret leaves that stretch or the line breaks. It opens from the document's own operations (a text insert ending in "/"), never
 * from a key event, so a phone keyboard that types through composition opens it too, and so does the phone bar's add button,
 * which types the "/" itself. Choosing an entry removes the "/query" and makes the block (or runs the entry's own `run`).
 * The entries come from the block-type registry (`slashEntries`); matching, ranking and the recent blocks are shared modules
 * (editor/plugins/editor-ui: slashFuzzy, recentBlocks). The page adds the AI's "Write with AI…" last, in its own group (setExtra,
 * aiSlashEntries).
 * Used by: withInsertUi (the editor's change and Enter), SlashMenu (the panel), PageChrome (the keys), PhoneBar (the add button).
 */
import { Editor, Node, Range, Transforms, type Operation } from 'slate';
import type { AiSlashEntries } from '@/editor/ai/menus/useAiSlashEntries';
import { readRecent, recentFirst, recordUse, writeRecent } from '@/editor/plugins/editor-ui/recentBlocks';
import { rankBlocks, type SlashMatch } from '@/editor/plugins/editor-ui/slashFuzzy';
import { offsetIn, pointAt } from '../aiHost';
import { paragraphBlock } from '../commands';
import { nestedDef, slashEntries } from '../blocks';
import type { SlashAt, SlashEntry } from '../blocks/contract';
import { columnsSlash } from '../columns/columnsSlash';
import { isBlockElement, isVoidBlock, type BlockElement } from '../types';
import { blockIndex, insertBlockOfType } from './blockOps';

/** An entry of the menu: a block type's, or one the page adds (`ai`: the AI's "Write with AI…", in its own "AI" group). */
type SlashMenuEntry = Omit<SlashEntry, 'group'> & { group: SlashEntry['group'] | 'AI'; type: string; key: string; ai?: boolean };
export type SlashItem = SlashMenuEntry & { match: SlashMatch };

export interface SlashState {
  blockId: string;
  /** Where the "/" is, in characters from the start of the block's text. */
  slash: number;
  query: string;
  items: readonly SlashItem[];
  selected: number;
}

/** How long a query that matches nothing keeps the menu open (Yoopta's menu: 2 s). */
const NO_MATCH_MS = 2000;

/** The entries that make no block type (the layout's "Columns"). */
const LAYOUT_ENTRIES = [{ ...columnsSlash, type: 'Columns' }];

/**
 * The entries for a query, recent ones first (in the "Recent" group) when nothing is typed, best match first when something is;
 * `at` the block the menu is open in (some entries are not offered everywhere). The page's own entries (`extra`) come last, and
 * recent use does not move them.
 */
export function slashItems(query: string, recent: readonly string[], at?: SlashAt, extra: readonly SlashMenuEntry[] = []): SlashItem[] {
  const entries: SlashMenuEntry[] = [...recentFirst(slashEntries(at, LAYOUT_ENTRIES), recent, (entry) => entry.key), ...extra];
  return rankBlocks(query, entries).map(({ block, match }) => ({ ...block, match }));
}

/** The caret as (block index, offset in the block's text), when it is collapsed in a text block. */
function caret(editor: Editor): { index: number; offset: number } | null {
  const { selection } = editor;
  if (!selection || !Range.isCollapsed(selection)) return null;
  const index = selection.anchor.path[0];
  const block = index === undefined ? undefined : editor.children[index];
  // Not in a void, nor inside a table's cells (a block cannot go there).
  if (index === undefined || !isBlockElement(block) || isVoidBlock(block) || nestedDef(block.blockType)) return null;
  return { index, offset: offsetIn(editor, index, selection.anchor) };
}

export class SlashController {
  private state: SlashState | null = null;
  private readonly listeners = new Set<() => void>();
  private noMatchTimer: ReturnType<typeof setTimeout> | undefined;
  private extra: readonly SlashMenuEntry[] = [];

  constructor(private readonly editor: Editor) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  readonly get = (): SlashState | null => this.state;

  isOpen(): boolean {
    return this.state !== null;
  }

  private set(next: SlashState | null): void {
    if (next === this.state) return;
    this.state = next;
    clearTimeout(this.noMatchTimer);
    if (next && next.items.length === 0 && next.query !== '') this.noMatchTimer = setTimeout(() => this.close(), NO_MATCH_MS);
    this.listeners.forEach((listener) => listener());
  }

  close(): void {
    this.set(null);
  }

  /** The entries the page adds to the menu (the AI's, while Compass offers it), from the next time the menu opens or its query changes. */
  setExtra(entries: readonly SlashMenuEntry[]): void {
    this.extra = entries;
  }

  /**
   * After each change of the editor: opens on a "/" just typed in the right place (with the query typed after it in the same
   * change, if any), follows the query, or closes.
   * Enter calls it too, before it splits, with operations not announced yet.
   */
  afterChange(operations: readonly Operation[]): void {
    const at = caret(this.editor);
    const block = at ? this.editor.children[at.index] : undefined;
    const text = isBlockElement(block) ? Node.string(block) : '';
    if (this.state) {
      const { blockId, slash } = this.state;
      const query = text.slice(slash + 1, at?.offset ?? 0);
      if (!at || !isBlockElement(block) || block.blockId !== blockId || text[slash] !== '/' || at.offset <= slash || query.includes('\n')) return this.close();
      if (query === this.state.query) return;
      const items = slashItems(query, readRecent(), { editor: this.editor, blockId }, this.extra);
      // A query that matches nothing and goes on past a space is ordinary text.
      if (items.length === 0 && /\s$/.test(query)) return this.close();
      this.set({ ...this.state, query, items, selected: 0 });
      return;
    }
    // The "/" and the query after it can come in one change: keys held while the page took the focus are typed at once (keyHold).
    const typed = operations.some((op) => op.type === 'insert_text' && op.text.includes('/'));
    if (!typed || !at || !isBlockElement(block)) return;
    const slash = text.lastIndexOf('/', at.offset - 1);
    const query = text.slice(slash + 1, at.offset);
    if (slash < 0 || text[slash] !== '/' || /\s/.test(query)) return;
    const before = text.slice(0, slash);
    if (before !== '' && !/\s$/.test(before)) return;
    const items = slashItems(query, readRecent(), { editor: this.editor, blockId: block.blockId }, this.extra);
    if (query !== '' && items.length === 0) return;
    this.set({ blockId: block.blockId, slash, query, items, selected: 0 });
  }

  /** Highlights a row (the arrow keys wrap). */
  select(index: number): void {
    const { state } = this;
    if (!state || state.items.length === 0) return;
    const count = state.items.length;
    this.set({ ...state, selected: ((index % count) + count) % count });
  }

  move(by: 1 | -1): void {
    if (this.state) this.select(this.state.selected + by);
  }

  /** Inserts the highlighted entry (or the one at `index`). False when the menu is shut or has nothing to insert. */
  choose(index?: number): boolean {
    const { state, editor } = this;
    const item = state?.items[index ?? state.selected];
    if (!state || !item) return false;
    this.close();
    writeRecent(recordUse(readRecent(), item.key));
    const at = blockIndex(editor, state.blockId);
    if (at < 0) return true;
    const end = caret(editor)?.offset ?? state.slash + 1 + state.query.length;
    Transforms.delete(editor, { at: { anchor: pointAt(editor, at, state.slash), focus: pointAt(editor, at, end) } });
    const ctx = { editor, path: [at], insertDefault: () => insertBlockOfType(editor, [at], item.type) };
    if (item.run) void item.run(ctx);
    else ctx.insertDefault();
    return true;
  }
}

/**
 * The AI's "/" entries (editor/ai/menus/useAiSlashEntries: "Write with AI…") as entries of this menu: run on the line the menu was
 * opened in, once the "/query" is out of it.
 */
export function aiSlashEntries(ai: AiSlashEntries): SlashMenuEntry[] {
  return ai.options.map((option) => ({
    type: option.type,
    key: option.type,
    title: option.title,
    description: option.description ?? '',
    group: 'AI',
    icon: '',
    aliases: option.aliases ?? [],
    ai: true,
    run: ({ editor, path }) => {
      const line = editor.children[path[0] ?? -1];
      if (isBlockElement(line)) ai.actions[option.type]?.(line.blockId);
    },
  }));
}

const controllers = new WeakMap<Editor, SlashController>();

/** The slash menu of an editor (made on first use). */
export function slashOf(editor: Editor): SlashController {
  let controller = controllers.get(editor);
  if (!controller) {
    controller = new SlashController(editor);
    controllers.set(editor, controller);
  }
  return controller;
}

/**
 * Opens the menu the way typing "/" does, for the phone bar's add button: on the block at the caret when it is an empty
 * paragraph, else on a new paragraph under it.
 */
export function openSlashBelow(editor: Editor): void {
  const index = editor.selection?.anchor.path[0];
  const block = index === undefined ? undefined : editor.children[index];
  if (index === undefined || !isBlockElement(block)) return;
  const empty = block.blockType === 'Paragraph' && !isVoidBlock(block) && Node.string(block) === '';
  if (!empty) {
    const line: BlockElement = { ...paragraphBlock(), depth: block.depth };
    Transforms.insertNodes(editor, line, { at: [index + 1] });
    Transforms.select(editor, Editor.start(editor, [index + 1]));
  }
  Transforms.insertText(editor, '/');
}

/** The menu's keys, for the page's one key listener (PageChrome). True when the key was the menu's. */
export function slashKey(editor: Editor, event: KeyboardEvent): boolean {
  const slash = slashOf(editor);
  if (!slash.isOpen() || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return false;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') slash.move(event.key === 'ArrowDown' ? 1 : -1);
  else if (event.key === 'Enter' && !event.shiftKey) slash.choose();
  else if (event.key === 'Escape') slash.close();
  else return false;
  return true;
}
