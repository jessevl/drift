/**
 * @file TableView.tsx
 * @description The table element in the page (with the
 * parts of plugins/table: the options popover, the notices, the scroll rail, the column menu, the convert sheet): "Table options" above its
 * corner (the header, banding and frozen-column switches, Copy as CSV, Convert to database, Open as database), the compatibility
 * banner of a table saved in an older format, the "Make it a database" chip for a moment after a paste from a spreadsheet,
 * the rows in a box that scrolls sideways with a fade on the cut side and a drawn scroll bar, and "Add row" and "Add column" at its
 * edges (always shown on a phone). It provides the rows and cells their table (tableContext), tracks the rectangle of cells a
 * selection covers (tinted, and its count, sum and average in the stage's status line) and the column being resized. Every button
 * keeps the caret where it is; read-only pages show the table alone.
 * Used by: the table block (table.tsx: its element views).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import { autoUpdate, flip, offset, shift, useFloating } from '@floating-ui/react';
import { Editor, Node, Path, Transforms } from 'slate';
import { HistoryEditor } from 'slate-history';
import { ReactEditor, useReadOnly, useSlateSelector, useSlateStatic } from 'slate-react';
import { refocus } from '../../keyHold';
import { toastError, toastSuccess } from '@frameer/components';
import { useCurrentPageId } from '@/editor/PageEditorContext';
import { isTableCell } from '@/editor/plugins/table/commandSets/helpers';
import { deleteColumn, duplicateColumn, insertColumn, insertRow, moveColumn, setColumnEntry, setColumnWidth, tableFitsColumn, toggleTableSwitch } from '@/editor/plugins/table/commandSets/tableOps';
import { ColumnMenu, type ColumnActions } from '@/editor/plugins/table/components/ColumnMenu';
import { ConvertSheet, type ConvertMode } from '@/editor/plugins/table/components/ConvertSheet';
import { TableBlockOptions } from '@/editor/plugins/table/components/TableBlockOptions';
import { CompatibilityBanner, PasteChip } from '@/editor/plugins/table/components/TableNotices';
import { TableScrollRail } from '@/editor/plugins/table/components/TableScrollRail';
import { createBaseFromTable, embedHeightFor } from '@/editor/plugins/table/convertTable';
import type { TableElement } from '@/editor/plugins/table/types';
import { fitWidth } from '@/editor/plugins/table/utils/fitWidth';
import { useScrollEdges } from '@/editor/plugins/table/utils/useScrollEdges';
import { useOpensAtLeft } from './opensAtLeft';
import { Plus } from '@/items/icons/lucide';
import { getCellRect, getCellsInRect, isMultiCellRect, type CellRect } from '@/lib/table/cellRange';
import { tableDataToCSV, tableToClipboardData } from '@/lib/table/clipboard';
import { selectionSummary } from '@/lib/table/selectionSummary';
import type { TableConversion } from '@/lib/table/tableToBase';
import { useStageStatsStore } from '@/stores/stageStatsStore';
import { isBlockElement } from '../../types';
import type { TextRenderProps } from '../contract';
import { replaceTableWithBase } from './convert';
import { TableUiContext, type TableUi } from './tableContext';

/** Keeps presses on the table's buttons from reaching the editor (the caret and a phone's keyboard stay). */
const keepOut = (event: SyntheticEvent) => event.stopPropagation();
const holdCaret = (event: SyntheticEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

/** One undo step for a change. */
function step(editor: Editor, change: () => void): void {
  if (HistoryEditor.isHistoryEditor(editor)) HistoryEditor.withNewBatch(editor, change);
  else change();
}

/** The table's path, or null for a moment while blocks change. */
function pathOf(editor: Editor, element: TextRenderProps['element']): Path | null {
  try {
    return ReactEditor.findPath(editor as ReactEditor, element);
  } catch {
    return null;
  }
}

/** The rectangle of cells the selection covers in this table, as a key that changes only when it does ('' when none). */
function rectKeyOf(editor: Editor, tablePath: Path | null): string {
  const rect = tablePath && editor.selection ? getCellRect(editor, editor.selection) : null;
  if (!tablePath || !isMultiCellRect(rect) || !Path.equals(rect.tablePath, tablePath)) return '';
  return `${rect.top},${rect.left},${rect.bottom},${rect.right}`;
}

/** The column menu's actions on column `index` of the table at `tablePath`. */
function columnActions(editor: Editor, table: TableElement, tablePath: Path, index: number): ColumnActions {
  const cell = [...tablePath, 0, index];
  return {
    insert: (mode) => step(editor, () => void insertColumn(editor, cell, mode)),
    duplicate: () => step(editor, () => duplicateColumn(editor, cell)),
    move: (direction) =>
      step(editor, () => {
        const target = (direction > 0 ? Editor.next : Editor.previous)(editor, { at: cell, match: (n, p) => isTableCell(n) && p.length === cell.length });
        if (target && Path.equals(Path.parent(target[1]), Path.parent(cell))) moveColumn(editor, cell, target[1]);
      }),
    align: (alignment) => step(editor, () => setColumnEntry(editor, tablePath, 'columnAlignments', index, alignment)),
    setColor: (color) => step(editor, () => setColumnEntry(editor, tablePath, 'columnBackgroundColors', index, color)),
    fitToText: () => step(editor, () => setColumnWidth(editor, tablePath, index, fitWidth(table, index))),
    remove: () => step(editor, () => void deleteColumn(editor, cell)),
  };
}

const QUICK_ADD = 'absolute h-7 w-7 flex items-center justify-center opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity duration-150 rounded-full border shadow-sm z-20';
const QUICK_ADD_STYLE = { borderColor: 'var(--color-border-default)', backgroundColor: 'var(--color-surface-base)', color: 'var(--color-text-secondary)' };

/** "Add row" under the table and "Add column" at its right (on hover; always on a phone); the caret goes into what was added. */
function QuickAdd({ editor, tablePath, rows, columns }: { editor: Editor & ReactEditor; tablePath: Path | null; rows: number; columns: number }) {
  const add = (what: 'row' | 'column') => () => {
    if (!tablePath) return;
    step(editor, () => {
      const made = what === 'row' ? insertRow(editor, [...tablePath, Math.max(0, rows - 1)], 'after') : insertColumn(editor, [...tablePath, 0, Math.max(0, columns - 1)], 'after');
      if (made) Transforms.select(editor, Editor.start(editor, made));
    });
    refocus(editor);
  };
  return (
    <>
      {([['row', 'bottom-0 left-1/2 -translate-x-1/2'], ['column', 'right-0 top-1/2 -translate-y-1/2']] as const).map(([what, place]) => (
        <button key={what} type="button" contentEditable={false} onMouseDown={holdCaret} onClick={(event) => { keepOut(event); add(what)(); }} aria-label={`Add ${what}`} title={`Add ${what}`} className={`${QUICK_ADD} ${place}`} style={QUICK_ADD_STYLE}>
          <Plus className="w-4 h-4" />
        </button>
      ))}
    </>
  );
}

export function TableView({ attributes, children, element }: TextRenderProps) {
  // Slate interop: Drift does not augment Slate's editor type (its types are read through guards, see types.ts), so the React editor is named here.
  const editor = useSlateStatic() as Editor & ReactEditor;
  const readOnly = useReadOnly();
  const pageId = useCurrentPageId();
  const table = element as unknown as TableElement;
  const tablePath = pathOf(editor, element);
  const block = tablePath ? editor.children[tablePath[0] ?? -1] : undefined;
  const blockId = isBlockElement(block) ? block.blockId : '';
  const rectKey = useSlateSelector((current) => rectKeyOf(current, pathOf(current, element)));
  const [columnMenu, setColumnMenu] = useState<number | null>(null);
  const [convertMode, setConvertMode] = useState<ConvertMode | null>(null);
  const blockRef = useRef<HTMLDivElement | null>(null);
  const resizing = useRef(false);
  const { setBox, scrolling, style: scrollStyle, onScroll } = useScrollEdges();
  const atLeft = useOpensAtLeft();
  const setScroller = useCallback((scroller: HTMLDivElement | null) => {
    setBox(scroller);
    atLeft(scroller);
  }, [setBox, atLeft]);
  const { refs, floatingStyles } = useFloating({ placement: 'bottom-start', open: columnMenu !== null, middleware: [offset(4), flip(), shift({ padding: 8 })], whileElementsMounted: autoUpdate });

  const rows = table.children as unknown as Array<{ id?: string; children?: unknown[] }>;
  const columnCount = rows[0]?.children?.length ?? 0;
  const fit = tableFitsColumn(table);
  // Cells are redrawn when the rows change (a row added above the first moves the header and the column edges), not per letter.
  const rowKey = rows.map((row) => row.id ?? '').join(',');
  const pathKey = tablePath?.join('.') ?? '';

  const rect = useMemo<CellRect | null>(() => {
    const [top = 0, left = 0, bottom = 0, right = 0] = rectKey.split(',').map(Number);
    return rectKey && tablePath ? { tablePath, top, left, bottom, right } : null;
    // The rectangle is read from its key; the path only names the table.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rectKey, pathKey]);

  // A block of selected cells says what it holds in the status line (count, sum and average), as a selection in a base does.
  useEffect(() => {
    if (!rect) return undefined;
    try {
      const texts = getCellsInRect(editor, rect).flat().map(([cell]) => Node.string(cell));
      useStageStatsStore.getState().publishText(selectionSummary(texts));
    } catch {
      return undefined;
    }
    return () => useStageStatsStore.getState().clear();
  }, [editor, rect]);

  const ui = useMemo<TableUi>(
    () => ({
      blockId,
      tablePath: tablePath ?? [],
      props: table.props ?? {},
      columnCount,
      fit,
      readOnly,
      rect,
      openColumnMenu: (index, anchor) => {
        refs.setReference(anchor);
        setColumnMenu(index);
      },
      resizeStart: (cell) => {
        resizing.current = false;
        if (!fit || !tablePath) return;
        // Widening a column of a table that fills the text column keeps the others as they are drawn: their widths are stored first.
        step(editor, () => [...(cell.parentElement?.children ?? [])].forEach((other, index) => setColumnWidth(editor, tablePath, index, Math.round(other.getBoundingClientRect().width))));
        resizing.current = true;
      },
      resizeMove: (index, width) => {
        if (!tablePath) return;
        // A drag is one undo step: its first width starts one, the others join it.
        const change = () => setColumnWidth(editor, tablePath, index, width);
        if (!HistoryEditor.isHistoryEditor(editor)) change();
        else if (resizing.current) HistoryEditor.withMerging(editor, change);
        else HistoryEditor.withNewBatch(editor, change);
        resizing.current = true;
      },
    }),
    // The parts a cell draws from; the rows' ids stand for the table's shape.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [blockId, pathKey, table.props, columnCount, fit, readOnly, rect, rowKey, editor, refs],
  );

  const copyCsv = () => {
    navigator.clipboard.writeText(tableDataToCSV(tableToClipboardData(table))).then(
      () => toastSuccess('Copied the table as CSV'),
      () => toastError('Could not copy the table'),
    );
  };

  const canConvert = !readOnly && pageId !== null;
  const confirmConvert = async (conversion: TableConversion) => {
    if (!pageId) return;
    if (!navigator.onLine) throw new Error('Go online to make a database');
    const base = await createBaseFromTable(pageId, conversion);
    if (convertMode !== 'replace') {
      toastSuccess('Made a database next to this page');
      return;
    }
    const height = embedHeightFor(blockRef.current?.offsetHeight ?? 0);
    replaceTableWithBase(editor, { blockId, tableId: table.id }, { id: base.id, viewId: conversion.doc.viewOrder[0] ?? '' }, height);
    toastSuccess('Converted the table to a database', () => {
      if (HistoryEditor.isHistoryEditor(editor)) editor.undo();
    });
  };

  const tableClasses = ['yoopta-table', rect ? 'yoopta-table-selecting' : '', table.props?.alternatingRows ? 'yoopta-table-alternating' : '', table.props?.headerRow ? 'yoopta-table-has-header' : '', table.props?.freezeFirstColumn ? 'yoopta-table-freeze-first' : '', fit ? 'yoopta-table-fit' : ''].filter(Boolean).join(' ');

  return (
    <TableUiContext.Provider value={ui}>
      <div {...attributes} ref={(node) => { attributes.ref(node); blockRef.current = node; }} className="yoopta-table-block en-table relative group" data-element-type="table">
        {!readOnly && (
          <div className="yoopta-table-options flex items-center gap-0.5" contentEditable={false} onClick={keepOut}>
            <TableBlockOptions blockId={blockId} props={table.props} onToggle={(key) => tablePath && step(editor, () => toggleTableSwitch(editor, tablePath, key))} onCopyCsv={copyCsv} onConvert={setConvertMode} />
          </div>
        )}
        <div contentEditable={false} onMouseDown={keepOut} onClick={keepOut}>
          <CompatibilityBanner table={table} tableId={table.id} canConvert={canConvert} onConvert={() => setConvertMode('replace')} />
          {canConvert && <PasteChip tableId={table.id} onConvert={() => setConvertMode('replace')} />}
        </div>
        {/* The sideways scroll box; its system bar is hidden for the drawn one under it, which every platform shows. */}
        <div ref={setScroller} onScroll={onScroll} style={scrollStyle} data-testid="table-scroll" className="yoopta-table-scroll overflow-x-auto overflow-y-visible [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div className={`yoopta-table-zoom relative ${fit ? 'block' : 'inline-block'} overflow-visible pr-5 pb-5`}>
            <div className="yoopta-table-wrapper">
              <table className={tableClasses}>
                <tbody>{children}</tbody>
              </table>
            </div>
            {!readOnly && <QuickAdd editor={editor} tablePath={tablePath} rows={rows.length} columns={columnCount} />}
          </div>
        </div>
        {scrolling && <TableScrollRail box={scrolling} />}
        {columnMenu !== null && tablePath && (
          <ColumnMenu
            key={`${blockId}-${columnMenu}`}
            id={`column-options-${blockId}-${columnMenu}`}
            alignment={table.props?.columnAlignments?.[columnMenu] ?? 'left'}
            color={table.props?.columnBackgroundColors?.[columnMenu] ?? null}
            actions={columnActions(editor, table, tablePath, columnMenu)}
            onClose={() => setColumnMenu(null)}
            refs={refs}
            style={floatingStyles}
          />
        )}
        {convertMode && <ConvertSheet table={table} mode={convertMode} onClose={() => setConvertMode(null)} onConfirm={confirmConvert} />}
      </div>
    </TableUiContext.Provider>
  );
}
