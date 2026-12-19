/**
 * @file render.tsx
 * @description How the page draws its nodes. A block wrapper is a `div` with `data-yoopta-block-id` (so the selectors,
 * presence offsets and tests written for Yoopta's DOM still find blocks), its depth as an indent and the list counters (numbers by
 * CSS counters so an item never has to redraw when one above it changes); inside it the block's element, drawn by its registered
 * type (`blocks/`); a leaf draws its marks and its highlight. A void block is drawn by its registered type inside a shell the caret steps over, outlined when selected (tinted when a wider selection takes it whole); a
 * block no type can edit is a quiet card naming it. Links are the one inline element. A block in a column is drawn into its column
 * (columns/ColumnPlacement).
 * Ported from harbour@2e8cf12:frontend/src/ui/rich/richViews.tsx (the element switch, the void rule view, the leaf marks).
 * Used by: BlockEditor.
 */
import type { CSSProperties } from 'react';
import { Range } from 'slate';
import { useFocused, useSelected, useSlateSelection, type RenderElementProps, type RenderLeafProps } from 'slate-react';
import { blockDef, nestedElementView, textDef, textDefOfElement } from './blocks';
import { ColumnPlacement } from './columns/ColumnPlacement';
import { MAX_DEPTH, isBlockElement, isContentElement, isVoidBlock, type BlockElement, type TextLeaf } from './types';

const range = (from: number) => Array.from({ length: Math.max(0, MAX_DEPTH + 1 - from) }, (_, i) => `en-n${from + i}`).join(' ');

/** The list counters a block sets: a counting item (numbered) counts at its depth and restarts the deeper ones; any other block restarts its own depth and deeper. */
function counters(block: BlockElement): CSSProperties {
  if (textDef(block.blockType)?.counts) return { counterIncrement: `en-n${block.depth}`, counterReset: range(block.depth + 1) || undefined };
  return { counterReset: range(block.depth) };
}

function BlockWrapper({ attributes, children, element }: RenderElementProps & { element: BlockElement }) {
  return (
    <ColumnPlacement blockId={element.blockId}>
      <div
        {...attributes}
        data-yoopta-block=""
        data-yoopta-block-id={element.blockId}
        data-block-type={element.blockType}
        data-depth={element.depth}
        className="en-block"
        // The depth is a CSS variable: each block type's indent is its stylesheet's (a paragraph 1.5rem a level, a list item 1rem).
        style={{ ...counters(element), '--en-depth': element.depth } as CSSProperties}
      >
        {children}
      </div>
    </ColumnPlacement>
  );
}

/** A block the kernel passes through untouched: a quiet card naming it. */
function OpaqueBlock({ block }: { block: BlockElement }) {
  return (
    <div className="my-1 rounded-md bg-[var(--color-surface-inset)] px-3 py-2 text-[13px] text-[var(--color-text-secondary)]" data-testid="opaque-block">
      {block.blockType} (kept as it is; not editable here yet)
    </div>
  );
}

/** A void block: its registered view (or the opaque card) in a shell the caret steps over, outlined when selected. */
function VoidBlock({ attributes, children, element }: RenderElementProps & { element: BlockElement }) {
  const selected = useSelected();
  const focused = useFocused();
  // Inside a selection that reaches past it the void is tinted as the text around it is (Drift: `data-range-whole`); alone, outlined.
  const selection = useSlateSelection();
  const inRange = selected && selection !== null && Range.isExpanded(selection);
  const ring = selected && focused && !inRange ? 'outline outline-2 outline-[var(--color-accent-primary)]' : '';
  const def = blockDef(element.blockType);
  return (
    <ColumnPlacement blockId={element.blockId}>
      <div {...attributes} data-yoopta-block="" data-yoopta-block-id={element.blockId} data-block-type={element.blockType} data-depth={element.depth} className="en-block" style={counters(element)}>
        <div contentEditable={false} className={`rounded-md ${ring}`} data-range-whole={inRange ? 'true' : undefined}>
          {def?.kind === 'void' ? <def.Render block={element} selected={selected && focused} /> : <OpaqueBlock block={element} />}
        </div>
        {children}
      </div>
    </ColumnPlacement>
  );
}

export function ElementView(props: RenderElementProps) {
  const { attributes, children, element } = props;
  if (isBlockElement(element)) return isVoidBlock(element) ? <VoidBlock {...props} element={element} /> : <BlockWrapper {...props} element={element} />;
  if (!isContentElement(element)) return <div {...attributes}>{children}</div>;
  if (element.type === 'link') {
    const url = typeof element.props?.url === 'string' ? element.props.url : undefined;
    return <a {...attributes} href={url}>{children}</a>;
  }
  const def = textDefOfElement(element.type);
  if (def) return <def.Render {...props} element={element} />;
  const nested = nestedElementView(element.type);
  if (nested) return <nested.Render {...props} element={element} />;
  return <p {...attributes} data-element-type={element.type}>{children}</p>;
}
export function LeafView({ attributes, children, leaf }: RenderLeafProps) {
  const marks = leaf as TextLeaf;
  let out = children;
  if (marks.code) out = <code>{out}</code>;
  if (marks.strike) out = <s>{out}</s>;
  if (marks.underline) out = <u>{out}</u>;
  if (marks.italic) out = <em>{out}</em>;
  if (marks.bold) out = <strong>{out}</strong>;
  const { backgroundColor, color } = marks.highlight ?? {};
  if (backgroundColor || color) out = <span className="en-highlight" style={{ backgroundColor, color }}>{out}</span>;
  return <span {...attributes}>{out}</span>;
}
