/**
 * @file ColumnPlacement.tsx
 * @description How a block in a column is drawn in the page. The document stays one flat list of block wrappers, so
 * columns are drawn, not nested: the first block of a group in the page draws the group where it stands (a row of columns with the
 * resize handles between them: `data-column-group-container`, `data-column-group`, `data-column-index`),
 * and every block of the group, that one included, is drawn into its column through a portal into the column's element (the
 * store's, so a block keeps its DOM when the group's first block changes). Its place in the column is the flex `order`, so the
 * column reads top to bottom by `orderInColumn` whatever the blocks' order in the page. The editable keeps every block inside it
 * (the columns are in its DOM), so the caret, the selection, typing and the phone keyboard work as on any block. A block in no
 * column is drawn as it is.
 * Used by: render.tsx (every block wrapper).
 */
import { Fragment, useCallback, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useReadOnly, useSlateStatic } from 'slate-react';
import { ColumnResizeHandle } from '@/editor/columns/ColumnResizeHandle';
import { columnsOf, type ColumnStore, type GroupView } from './columnStore';
import './columns.css';

/** A column's slot in the group: it takes the store's element for the column in (and gives it back when it goes). */
function ColumnSlot({ element, groupId, columnIndex, flex }: { element: HTMLElement; groupId: string; columnIndex: number; flex: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const slot = ref.current;
    if (!slot) return undefined;
    slot.appendChild(element);
    return () => {
      if (element.parentNode === slot) slot.removeChild(element);
    };
  }, [element]);
  return <div ref={ref} className="en-column" data-column-group={groupId} data-column-index={columnIndex} style={{ flex }} />;
}

/** The group, drawn by its first block in the page: its columns side by side with a resize handle between each two. */
function ColumnGroup({ group, store }: { group: GroupView; store: ColumnStore }) {
  const { groupId, columns, widths, columnCount } = group;
  const onResize = useCallback((id: string, next: number[]) => store.resize(id, next), [store]);
  const onResizeEnd = useCallback(() => store.resizeDone(), [store]);
  // A read-only page (a version previewed) keeps the handle's 24 px gap between its columns, with no handle to drag.
  const readOnly = useReadOnly();
  return (
    <div className="en-column-group" data-column-group-container={groupId}>
      {columns.map((columnIndex) => (
        <Fragment key={columnIndex}>
          {columnIndex > 0 && (
            // Not text: the caret never goes in, and a press there is the handle's alone.
            <div className="en-column-gap" contentEditable={false} onMouseDown={(event) => event.preventDefault()}>
              {readOnly ? <div className="w-6" /> : <ColumnResizeHandle groupId={groupId} leftColIndex={columnIndex - 1} columnWidths={widths as number[]} onResize={onResize} onResizeEnd={onResizeEnd} />}
            </div>
          )}
          <ColumnSlot element={store.columnElement(groupId, columnIndex)} groupId={groupId} columnIndex={columnIndex} flex={widths[columnIndex] ?? 1 / columnCount} />
        </Fragment>
      ))}
    </div>
  );
}

/** Draws `children` (a block's wrapper) in its column when it sits in one, else as it is. */
export function ColumnPlacement({ blockId, children }: { blockId: string; children: ReactNode }) {
  const store = columnsOf(useSlateStatic());
  const subscribe = useCallback((listener: () => void) => store.subscribe(blockId, listener), [store, blockId]);
  const placement = useSyncExternalStore(subscribe, () => store.placement(blockId));
  if (!placement) return children;
  // Always a fragment of the group (or nothing) and the portal, so the portal keeps its place when this block starts or stops drawing the group.
  return (
    <>
      {placement.group ? <ColumnGroup group={placement.group} store={store} /> : null}
      {createPortal(
        <div data-column-block-id={blockId} className="en-column-block" style={{ order: placement.orderInColumn }}>
          {children}
        </div>,
        store.columnElement(placement.groupId, placement.columnIndex),
      )}
    </>
  );
}
