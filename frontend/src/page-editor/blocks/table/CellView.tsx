/**
 * @file CellView.tsx
 * @description A table's rows and cells in the page (with the classes of the table's
 * stylesheet, plugins/table/styles.css): a cell is a header (`th`) in the header row or column, takes its
 * own colour or its column's, its column's alignment, and the width its column was given (or an equal share when the table fills
 * the text column); it is tinted when a selection across cells covers it. The first cell of a row holds the row's grip and menu
 * (Row options), a first-row cell its column's menu button and width edge. The grips and buttons keep the caret where it is.
 * Used by: the table block (table.tsx: its element views).
 */
import { useContext, type CSSProperties } from 'react';
import { Editor, Path, Transforms } from 'slate';
import { HistoryEditor } from 'slate-history';
import { ReactEditor, useSlateStatic } from 'slate-react';
import { resolveColor } from '@/editor/editorColors';
import { isTableRow } from '@/editor/plugins/table/commandSets/helpers';
import { deleteRow, duplicateRow, insertRow, moveRow, setRowColor } from '@/editor/plugins/table/commandSets/tableOps';
import { ColumnEdge } from '@/editor/plugins/table/components/ColumnEdge';
import { RowHandle } from '@/editor/plugins/table/components/RowHandle';
import { RowMenu, type RowActions } from '@/editor/plugins/table/components/RowMenu';
import type { BackgroundColor, TableCellElement, TableRowElement } from '@/editor/plugins/table/types';
import type { TextRenderProps } from '../contract';
import { inRect, TableUiContext } from './tableContext';

/** The element's path now, or null for a moment while rows change. */
function pathOf(editor: Editor, element: TextRenderProps['element']): Path | null {
  try {
    return ReactEditor.findPath(editor as ReactEditor, element);
  } catch {
    return null;
  }
}

/** One undo step for a menu action. */
function step(editor: Editor, change: () => void): void {
  if (HistoryEditor.isHistoryEditor(editor)) HistoryEditor.withNewBatch(editor, change);
  else change();
}

/** The row menu's actions on the row at `rowPath`. */
function rowActions(editor: Editor, rowPath: Path): RowActions {
  return {
    insert: (mode) =>
      step(editor, () => {
        const made = insertRow(editor, rowPath, mode);
        if (made) Transforms.select(editor, Editor.start(editor, made));
      }),
    duplicate: () => step(editor, () => duplicateRow(editor, rowPath)),
    move: (direction) =>
      step(editor, () => {
        const target = (direction > 0 ? Editor.next : Editor.previous)(editor, { at: rowPath, match: (n, p) => isTableRow(n) && p.length === rowPath.length });
        if (target) moveRow(editor, rowPath, target[1]);
      }),
    setColor: (color) => step(editor, () => setRowColor(editor, rowPath, color)),
    remove: () => step(editor, () => deleteRow(editor, rowPath)),
  };
}

/** The row's colour, or null (also while the row is gone for a moment). */
function rowColor(editor: Editor, rowPath: Path): BackgroundColor {
  try {
    const [row] = Editor.node(editor, rowPath);
    return isTableRow(row) ? (row.props?.backgroundColor ?? null) : null;
  } catch {
    return null;
  }
}

export function RowView({ attributes, children, element }: TextRenderProps) {
  const color = resolveColor((element as unknown as TableRowElement).props?.backgroundColor);
  return (
    <tr {...attributes} className="yoopta-table-row" data-element-id={element.id} style={color ? { backgroundColor: color.bg, color: color.text } : undefined}>
      {children}
    </tr>
  );
}

export function CellView({ attributes, children, element }: TextRenderProps) {
  // Slate interop: Drift does not augment Slate's editor type (its types are read through guards, see types.ts), so the React editor is named here.
  const editor = useSlateStatic() as Editor & ReactEditor;
  const ui = useContext(TableUiContext);
  const cell = element as unknown as TableCellElement;
  const path = pathOf(editor, element);
  const column = path?.[path.length - 1] ?? 0;
  const row = path?.[path.length - 2] ?? 0;
  const props = ui?.props;
  const isHeader = (row === 0 && props?.headerRow === true) || (column === 0 && props?.headerColumn === true);
  const width = cell.props?.width || 200;

  // The cell's own colour, else its column's.
  const own = resolveColor(cell.props?.backgroundColor);
  const ofColumn = resolveColor(props?.columnBackgroundColors?.[column], true);
  const background = own?.bg || ofColumn?.bg || undefined;
  const style: CSSProperties = {
    ...(ui?.fit ? { width: `${100 / Math.max(1, ui.columnCount)}%` } : { maxWidth: width, minWidth: width }),
    backgroundColor: background,
    color: own?.text || ofColumn?.text || undefined,
    textAlign: props?.columnAlignments?.[column] ?? 'left',
  };
  const Tag: 'th' | 'td' = isHeader ? 'th' : 'td';
  const editable = ui !== null && !ui.readOnly;
  const rowPath = path ? Path.parent(path) : null;

  return (
    <Tag
      {...attributes}
      scope={isHeader ? 'col' : undefined}
      data-cell-selected={ui && inRect(ui.rect, row, column) ? 'true' : undefined}
      data-has-bg={!!background || isHeader || undefined}
      style={style}
      className={`yoopta-table-data-cell ${isHeader ? 'yoopta-table-data-cell-head' : ''}`}
    >
      <div className="yoopta-table-data-cell-content relative">{children}</div>
      {editable && column === 0 && rowPath && (
        <RowHandle
          holdFocus
          onOpen={() => {
            if (path) Transforms.select(editor, Editor.start(editor, path));
          }}
          renderMenu={(close, anchor) => (
            <RowMenu
              {...anchor}
              id={`row-options-${ui.blockId}`}
              color={rowColor(editor, rowPath)}
              actions={rowActions(editor, rowPath)}
              onClose={close}
            />
          )}
        />
      )}
      {editable && row === 0 && (
        <ColumnEdge columnIndex={column} width={width} onOpenMenu={(anchor) => ui.openColumnMenu(column, anchor)} onResize={(next) => ui.resizeMove(column, next)} onResizeStart={ui.resizeStart} />
      )}
    </Tag>
  );
}
