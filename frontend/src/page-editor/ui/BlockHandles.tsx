/**
 * @file BlockHandles.tsx
 * @description The two buttons beside the block under the pointer, on the desktop:
 * "+" ("Add block") puts an empty paragraph under the block with the caret in it, and the grip ("Drag to reorder") opens the block
 * menu on a click, selecting the block (or keeping the selection it is part of), and moves the block, or the selected blocks it
 * belongs to, on a drag, with the drop line where they would land, or the mark of a drop into the columns (useBlockDrag). They follow
 * the pointer over the page and its left margin (in a group, the column under it: columns/columnDrag), sit at the first line of the
 * block, step aside while a key is typed, and freeze while the menu is open.
 * Used by: PageChrome (desktop).
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { Transforms, type Editor } from 'slate';
import { ReactEditor } from 'slate-react';
import { refocus } from '../keyHold';
import { useContextMenu } from '@frameer/components/ui/ContextMenu';
import type { AiPageHost } from '@/editor/ai/aiHost';
import { GripVertical, PlusIcon } from '@/items/icons/lucide';
import { DropLine } from '@/editor/columns/dropLine';
import { ColumnDropMark } from '@/editor/columns/columnDropMark';
import { paragraphBlock } from '../commands';
import { blockUnder } from '../columns/columnDrag';
import { isBlockElement } from '../types';
import { blockIndex, type BlockRun } from './blockOps';
import { blockMenuItems, blockMenuLabel } from './blockMenu';
import { blockSelectionOf } from './blockSelection';
import { pageOf } from './blockKeys';
import { useBlockDrag } from './useBlockDrag';

interface Hover {
  blockId: string;
  top: number;
  left: number;
  /** Beside a block in a column after the first, the handles sit over the column to its left, so they get the floating material. */
  overText: boolean;
}

/** How far left of the text the pointer still counts as over a block (the buttons live there). */
const GUTTER = 72;
const BUTTON = 'flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--ink-3)] hover:bg-[var(--paper-3)] hover:text-[var(--ink)] [&_svg]:h-4 [&_svg]:w-4';

/** Where the buttons go for a block: centred on its first line, left of its text, in the area's coordinates. */
function placeFor(block: HTMLElement, area: HTMLElement): Hover | null {
  const blockId = block.dataset.yooptaBlockId;
  if (!blockId) return null;
  const content = block.querySelector<HTMLElement>('[data-element-type]') ?? (block.firstElementChild as HTMLElement | null) ?? block;
  const rect = content.getBoundingClientRect();
  const box = area.getBoundingClientRect();
  const lineHeight = Number.parseFloat(getComputedStyle(content).lineHeight) || 28;
  const line = Math.min(lineHeight, rect.height || lineHeight);
  const overText = Number(block.closest('[data-column-index]')?.getAttribute('data-column-index') ?? 0) > 0;
  return { blockId, top: rect.top - box.top + (line - 24) / 2, left: rect.left - box.left - 54, overText };
}

interface Props {
  editor: Editor;
  areaRef: RefObject<HTMLElement | null>;
  /** Set to what opens the block menu over the selected blocks (the Menu key), anchored at the first of them. */
  openRef: MutableRefObject<(() => void) | null>;
  /** The page's AI host: the menu's AI row opens the AI panel for its blocks. */
  ai?: AiPageHost;
}

export function BlockHandles({ editor, areaRef, openRef, ai }: Props) {
  const [hover, setHover] = useState<Hover | null>(null);
  // The run the menu acts on: a ref, since the menu reads its entries as it opens, before a state would have rendered.
  const menuRun = useRef<BlockRun | null>(null);
  const grip = useRef<HTMLButtonElement>(null);
  const [label, setLabel] = useState('Block actions');
  const menu = useContextMenu(() => (menuRun.current ? blockMenuItems(editor, menuRun.current, ai) : []), { label });
  const frozen = menu.isOpen;
  const drag = useBlockDrag(editor);

  const placeAt = useCallback(
    (x: number, y: number) => {
      const page = pageOf(editor);
      const area = areaRef.current;
      if (!page || !area) return;
      const box = page.getBoundingClientRect();
      if (x < box.left - GUTTER || x > box.right || y < box.top || y > box.bottom) return setHover(null);
      // In a group, the block of the column under the pointer; between two columns the handles stay where they are.
      const block = blockUnder(page, x, y);
      if (block === 'keep') return;
      const next = block ? placeFor(block, area) : null;
      setHover((before) => (before && next && before.blockId === next.blockId && before.top === next.top && before.left === next.left ? before : next));
    },
    [editor, areaRef],
  );

  useEffect(() => {
    if (frozen || drag.dragging) return undefined;
    let frame = 0;
    const onMove = (event: MouseEvent) => {
      // Over the handles themselves (beside a column they can sit over the column to its left) they stay.
      if (event.target instanceof Element && event.target.closest('[data-block-chrome]')) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => placeAt(event.clientX, event.clientY));
    };
    // Typing hides them until the pointer moves again.
    const onKey = () => setHover(null);
    document.addEventListener('mousemove', onMove, { passive: true });
    document.addEventListener('keydown', onKey, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [frozen, drag.dragging, placeAt]);

  // The run a press on the grip acts on: the selection it is part of, else its own block (which becomes selected).
  const runFor = (blockId: string): BlockRun | null => {
    const store = blockSelectionOf(editor);
    const index = blockIndex(editor, blockId);
    if (index < 0) return null;
    const selected = store.run();
    if (selected && index >= selected.from && index <= selected.to) return selected;
    store.select(blockId);
    return { from: index, to: index };
  };

  const openMenu = () => {
    if (!hover || !grip.current) return;
    const run = runFor(hover.blockId);
    if (!run) return;
    menuRun.current = run;
    setLabel(blockMenuLabel(editor, run));
    menu.open(grip.current, pageOf(editor));
  };

  // The Menu key over selected blocks opens the same menu at the first of them.
  useEffect(() => {
    openRef.current = () => {
      const store = blockSelectionOf(editor);
      const run = store.run();
      const anchor = store.firstElement();
      if (!run || !anchor) return;
      menuRun.current = run;
      setLabel(blockMenuLabel(editor, run));
      menu.open(anchor, pageOf(editor));
    };
    return () => {
      openRef.current = null;
    };
  });

  const addBelow = () => {
    if (!hover) return;
    const index = blockIndex(editor, hover.blockId);
    const block = editor.children[index];
    if (index < 0 || !isBlockElement(block)) return;
    Transforms.insertNodes(editor, paragraphBlock(), { at: [index + 1], select: true });
    // Slate interop: the page's editor is a React editor; Drift does not augment Slate's editor type.
    refocus(editor as Editor & ReactEditor);
  };

  return (
    <>
      {hover ? (
        // Kept (unseen) while a drag runs: the grip holds the pointer capture.
        <div data-block-chrome="" data-testid="block-handles" className={`absolute z-10 flex items-center gap-0.5 ${hover.overText ? 'float-surface rounded-[8px]' : ''}`} style={{ top: hover.top, left: hover.left, opacity: drag.dragging ? 0 : 1 }} onMouseDown={(event) => event.preventDefault()}>
          <button type="button" aria-label="Add block" title="Add block" className={BUTTON} onClick={addBelow}>
            <PlusIcon />
          </button>
          <button
            ref={grip}
            type="button"
            aria-label="Drag to reorder"
            title="Drag to reorder"
            aria-haspopup="menu"
            className={`${BUTTON} cursor-grab`}
            onPointerDown={(event) => {
              const run = runFor(hover.blockId);
              if (run) drag.start(event, run, openMenu);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              openMenu();
            }}
          >
            <GripVertical />
          </button>
        </div>
      ) : null}
      {drag.gap ? <DropLine gap={drag.gap} /> : null}
      {drag.mark ? <ColumnDropMark indicator={drag.mark} /> : null}
      {menu.menu}
    </>
  );
}
