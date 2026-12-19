/**
 * @file blockSelection.ts
 * @description Whole blocks selected on the desktop (Escape at the caret, a drag from the page's margin, a click on a block's
 * handle, Ctrl+A twice), as a run from an anchor block to a focus block. The editor's own selection is set to span the run, from
 * the start of its first block to the end of its last, so copy, the AI menu and Tab already act on exactly those blocks; the
 * page hides the text highlight and tints the blocks instead (`data-block-selected` on each, `data-block-selection` on the
 * page). Any other change of the editor's selection (a click in the text, an arrow) ends it.
 * Used by: withInsertUi (the editor's changes), useBlockSelection (keys, mouse, clipboard), the block handle, the AI host.
 */
import { Editor, Range, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';
import { isBlockElement } from '../types';
import { blockIndex, type BlockRun } from './blockOps';

interface Selected {
  anchor: string;
  focus: string;
}

const MARK = 'data-block-selected';
const PAGE_MARK = 'data-block-selection';

export class BlockSelection {
  private selected: Selected | null = null;
  private readonly listeners = new Set<() => void>();
  // The editor's selection this store set itself: the change it makes is not a reason to end the block selection.
  private own: Range | null = null;
  private marked: HTMLElement[] = [];

  constructor(private readonly editor: Editor) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** Whether a block selection is on (for useSyncExternalStore: a stable value per state). */
  readonly isOn = (): boolean => this.selected !== null;

  /** The selected run, by index, or null. */
  run(): BlockRun | null {
    if (!this.selected) return null;
    const a = blockIndex(this.editor, this.selected.anchor);
    const f = blockIndex(this.editor, this.selected.focus);
    if (a < 0 || f < 0) return null;
    return { from: Math.min(a, f), to: Math.max(a, f) };
  }

  /** The anchor and focus block ids. */
  ends(): Selected | null {
    return this.selected;
  }

  /** Selects the blocks from `anchor` to `focus` (ids). */
  select(anchor: string, focus: string = anchor): void {
    const a = blockIndex(this.editor, anchor);
    const f = blockIndex(this.editor, focus);
    if (a < 0 || f < 0) return;
    this.selected = { anchor, focus };
    const [from, to] = a <= f ? [a, f] : [f, a];
    const range = { anchor: Editor.start(this.editor, [from]), focus: Editor.end(this.editor, [to]) };
    this.own = range;
    Transforms.select(this.editor, range);
    this.draw();
    this.listeners.forEach((listener) => listener());
  }

  /** Selects the blocks of a run (by index), the anchor at its top. */
  selectRun(run: BlockRun): void {
    const first = this.editor.children[run.from];
    const last = this.editor.children[run.to];
    if (isBlockElement(first) && isBlockElement(last)) this.select(first.blockId, last.blockId);
  }

  /** Ends the block selection; with `collapse` the editor's selection becomes a caret at the run's start. */
  clear(collapse = false): void {
    if (!this.selected) return;
    const run = this.run();
    this.selected = null;
    this.own = null;
    if (collapse && run && this.editor.selection) Transforms.select(this.editor, Editor.start(this.editor, [run.from]));
    this.draw();
    this.listeners.forEach((listener) => listener());
  }

  /** After each change of the editor: a selection that no longer spans the run whole ends the block selection; else it is drawn again. */
  afterChange(): void {
    if (!this.selected) return;
    const run = this.run();
    const selection = this.editor.selection;
    if (!run || !selection) return this.clear();
    if (this.own && Range.equals(selection, this.own)) return this.draw();
    const [start, end] = Range.edges(selection);
    const spans = start.path[0] === run.from && end.path[0] === run.to && Editor.isStart(this.editor, start, [run.from]) && Editor.isEnd(this.editor, end, [run.to]);
    if (!spans) return this.clear();
    this.own = selection;
    this.draw();
  }

  /** Marks the selected blocks and the page (the attributes are not React's, so they are set again after every change). */
  private draw(): void {
    for (const element of this.marked) element.removeAttribute(MARK);
    this.marked = [];
    let page: HTMLElement;
    try {
      page = ReactEditor.toDOMNode(this.editor as ReactEditor, this.editor);
    } catch {
      return; // Not on the page (a headless editor in the tests).
    }
    const run = this.run();
    if (!run) {
      page.removeAttribute(PAGE_MARK);
      return;
    }
    page.setAttribute(PAGE_MARK, 'true');
    for (let i = run.from; i <= run.to; i++) {
      const node = this.editor.children[i];
      if (!node) continue;
      try {
        const element = ReactEditor.toDOMNode(this.editor as ReactEditor, node);
        element.setAttribute(MARK, 'true');
        this.marked.push(element);
      } catch {
        // A block not drawn yet is marked on the next change.
      }
    }
  }

  /** The element of the run's first block, for the AI button that floats above it. */
  firstElement(): HTMLElement | null {
    const run = this.run();
    const node = run ? this.editor.children[run.from] : undefined;
    if (!node) return null;
    try {
      return ReactEditor.toDOMNode(this.editor as ReactEditor, node);
    } catch {
      return null;
    }
  }
}

const stores = new WeakMap<Editor, BlockSelection>();

/** The block selection of an editor (made on first use). */
export function blockSelectionOf(editor: Editor): BlockSelection {
  let store = stores.get(editor);
  if (!store) {
    store = new BlockSelection(editor);
    stores.set(editor, store);
  }
  return store;
}
