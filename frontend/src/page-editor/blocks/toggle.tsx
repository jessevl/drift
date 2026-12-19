/**
 * @file toggle.tsx
 * @description The toggle block (`Toggle` / `toggle`): a line with a chevron that hides the blocks indented
 * under it (its body: the blocks after it that sit deeper, up to the next one at its depth or shallower). Whether a toggle is open
 * is this device's (togglePrefs), and a closed one hides its body through ToggleFolding.
 * Keys: Enter on an empty toggle makes it a paragraph; Enter at the end of its line opens it and starts an empty line inside it;
 * Enter in the middle splits it as any line; Tab and Shift+Tab move it into and out of a toggle above; `+` and Space make a
 * paragraph one.
 * Used by: blocks/index.
 */
/* eslint-disable react-refresh/only-export-components -- a block type module exports its definition, which holds its views (hot reload falls back to a full reload) */
import type { SyntheticEvent } from 'react';
import { Node, Path, Transforms } from 'slate';
import { ReactEditor, useSlateStatic } from 'slate-react';
import { setToggleOpen, useToggleOpen } from '@/editor/plugins/toggle/togglePrefs';
import { ChevronRight } from '@/items/icons/lucide';
import { paragraphBlock } from '../commands';
import { isBlockElement } from '../types';
import type { KeyContext, TextBlockDef, TextRenderProps } from './contract';
import { nestInToggle, toParagraph } from './behaviours';

/** Keeps the press from reaching the editor underneath, which would move the caret. */
const keepOut = (event: SyntheticEvent) => event.stopPropagation();

/** The id of the block an element is drawn in ('' while it is not on the page). */
function useBlockIdOf(element: TextRenderProps['element']): string {
  // Slate interop: Drift does not augment Slate's editor type (its types are read through guards, see types.ts), so the React editor is named here.
  const editor = useSlateStatic() as ReactEditor;
  try {
    const path = ReactEditor.findPath(editor, element);
    const block = path.length > 1 ? Node.get(editor, path.slice(0, 1)) : null;
    return isBlockElement(block) ? block.blockId : '';
  } catch {
    return '';
  }
}

function ToggleView({ attributes, children, element }: TextRenderProps) {
  const blockId = useBlockIdOf(element);
  const open = useToggleOpen(blockId);
  return (
    <div {...attributes} data-element-type={element.type} className="en-toggle">
      <button
        type="button"
        contentEditable={false}
        className="en-toggle-chevron"
        aria-label={open ? 'Hide what is inside' : 'Show what is inside'}
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        // Toggled on the press, without taking the caret from the text; a keyboard click (no press, `detail` 0) toggles on the click.
        onPointerDown={(event) => {
          keepOut(event);
          event.preventDefault();
          setToggleOpen(blockId, !open);
        }}
        onClick={(event) => {
          keepOut(event);
          if (event.detail === 0) setToggleOpen(blockId, !open);
        }}
      >
        <ChevronRight className="pointer-events-none h-4 w-4" aria-hidden="true" style={{ transform: open ? 'rotate(90deg)' : undefined, transition: 'transform 120ms ease' }} />
      </button>
      <div className="en-toggle-text">{children}</div>
    </div>
  );
}

/** Enter: an empty toggle becomes a paragraph; at the end of its line the toggle opens and an empty line starts inside it. */
function enter(ctx: KeyContext): boolean {
  if (ctx.text === '') return toParagraph(ctx);
  if (!ctx.atEnd) return false;
  setToggleOpen(ctx.block.blockId, true);
  const line = { ...paragraphBlock(), depth: ctx.block.depth + 1 };
  Transforms.insertNodes(ctx.editor, line, { at: Path.next(ctx.path), select: true });
  return true;
}

export const toggle: TextBlockDef = {
  kind: 'text',
  type: 'Toggle',
  element: 'toggle',
  defaultProps: () => ({ nodeType: 'block' }),
  Render: ToggleView,
  rewritable: true,
  keys: { enter, tab: nestInToggle },
  shortcuts: { space: /^\+$/ },
  slash: { title: 'Toggle', description: 'A line that hides what is inside it', group: 'Blocks', icon: 'line:chevronright', shortcut: '+', aliases: ['toggle', 'collapse', 'collapsible', 'fold', 'details', 'expand', 'accordion', 'summary'] },
};
