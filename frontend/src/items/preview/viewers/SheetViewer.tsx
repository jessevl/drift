/**
 * @file SheetViewer.tsx
 * @description CSV, TSV and spreadsheets (XLSX, XLS, ODS): the first 10,000 rows of each sheet in a virtualized grid with row numbers, and tabs when there are several sheets. Delimited text (comma, semicolon, tab or pipe, detected from the first lines) is parsed here without SheetJS, reads the first 5 MB, uses its first row as a sticky header and says "First 10,000 of N rows"; workbooks go through SheetJS, fetched whole up to 40 MB. The compact mode is a small static table of the first rows.
 * Used by: the preview registry.
 */
import { useEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { formatBytes } from '@/lib/format';
import type { ViewerProps } from '../registry';
import { ViewerLoading, ViewerMessage } from './shared';
import { fetchBuffer, fetchRange } from './helpers';
import { detectDelimiter, parseDelimited } from './delimited';

const MAX_ROWS = 10_000;
const MAX_TEXT_BYTES = 5 << 20;
const COMPACT_TEXT_BYTES = 64 << 10;
const MAX_BOOK_BYTES = 40 << 20;
const MAX_COLUMNS = 200;
const ROW_HEIGHT = 30;
const COLUMN_WIDTH = 150;
const GUTTER = 52;

interface Sheet {
  name: string;
  rows: string[][];
  /** Rows in the file when known (delimited text); larger than `rows.length` when the grid is cut off. */
  total: number;
  /** The total is an estimate from the part that was read. */
  approximate: boolean;
  /** The first row is a header (delimited text), shown sticky in place of column letters. */
  header: boolean;
}

/** Spreadsheet column letters: 0 is A, 26 is AA. */
function columnLetters(index: number): string {
  let out = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}

async function readDelimited(source: ViewerProps['source'], name: string, limit: number, signal: AbortSignal): Promise<Sheet[]> {
  const { bytes } = await fetchRange(source.url, 0, limit, signal);
  const text = new TextDecoder('utf-8').decode(bytes);
  const parsed = parseDelimited(text, detectDelimiter(text, name), MAX_ROWS + 1); // + the header row
  // Only part of a large file was read: scale the count by the share of the bytes seen.
  const cut = source.size > bytes.length && bytes.length > 0;
  const total = cut ? Math.round((parsed.total * source.size) / bytes.length) : parsed.total;
  return [{ name: 'Sheet 1', rows: parsed.rows, total, approximate: cut, header: true }];
}

async function readWorkbook(source: ViewerProps['source'], signal: AbortSignal): Promise<Sheet[]> {
  const XLSX = await import('xlsx');
  const book = XLSX.read(await fetchBuffer(source.url, signal), { type: 'array', sheetRows: MAX_ROWS });
  return book.SheetNames.map((name) => {
    const sheet = book.Sheets[name];
    const rows = sheet ? XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: '', blankrows: true }) : [];
    const kept = rows.slice(0, MAX_ROWS).map((row) => row.slice(0, MAX_COLUMNS).map(String));
    return { name, rows: kept, total: kept.length, approximate: false, header: false };
  });
}

export function SheetViewer({ item, source, mode }: ViewerProps) {
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const isText = /\.(csv|tsv)$/i.test(item.name) || source.mime.startsWith('text/');
  const tooBig = !isText && source.size > MAX_BOOK_BYTES;

  useEffect(() => {
    if (tooBig) return;
    const abort = new AbortController();
    const read = isText ? readDelimited(source, item.name, mode === 'compact' ? COMPACT_TEXT_BYTES : MAX_TEXT_BYTES, abort.signal) : readWorkbook(source, abort.signal);
    read.then(setSheets, () => !abort.signal.aborted && setFailed(true));
    return () => abort.abort();
  }, [source, item.name, isText, tooBig, mode]);

  if (tooBig) return <ViewerMessage source={source}>This workbook ({formatBytes(source.size)}) is too large to preview.</ViewerMessage>;
  if (failed) return <ViewerMessage source={source}>This file can’t be read here.</ViewerMessage>;
  if (!sheets) return <ViewerLoading />;
  const sheet = sheets[active] ?? sheets[0];
  if (!sheet) return <ViewerMessage source={source}>This file has no sheets.</ViewerMessage>;

  if (mode === 'compact') return <CompactTable rows={sheet.rows} />;
  return (
    <div className="flex h-full w-full flex-col overflow-hidden rounded-[6px] bg-[var(--paper)]" data-testid="viewer-sheet">
      <Grid rows={sheet.header ? sheet.rows.slice(1) : sheet.rows} header={sheet.header ? (sheet.rows[0] ?? []) : null} label={`${sheet.name} of ${item.name}`} />
      <div className="flex h-10 flex-none items-center gap-1 border-t border-[var(--line)] bg-[var(--paper-2)] px-2 text-[13px]">
        {sheets.length > 1 ? (
          <div role="tablist" aria-label="Sheets" className="flex gap-1">
            {sheets.map((s, index) => (
              <button
                key={s.name}
                type="button"
                role="tab"
                aria-selected={index === active}
                onClick={() => setActive(index)}
                className={`h-7 rounded-full px-3 ${index === active ? 'bg-[var(--active)] font-medium text-[var(--ink)]' : 'text-[var(--ink-2)] hover:bg-[var(--hover)]'}`}
              >
                {s.name}
              </button>
            ))}
          </div>
        ) : null}
        <span className="ml-auto pr-2 text-[var(--ink-2)]" data-testid="sheet-rows">
          {rowsLabel(sheet)}
        </span>
      </div>
    </div>
  );
}

/** "1,200 rows", or "First 10,000 of 25,400 rows" when the grid is cut off. */
function rowsLabel(sheet: Sheet): string {
  // The header row is not counted as data.
  const skip = sheet.header ? 1 : 0;
  const shown = Math.max(0, sheet.rows.length - skip);
  const total = Math.max(0, sheet.total - skip);
  if (total > shown) return `First ${shown.toLocaleString('en')} of ${sheet.approximate ? 'about ' : ''}${total.toLocaleString('en')} rows`;
  return `${shown.toLocaleString('en')}${shown >= MAX_ROWS && !sheet.header ? '+' : ''} rows`;
}

function CompactTable({ rows }: { rows: string[][] }) {
  const shown = rows.slice(0, 8).map((row) => row.slice(0, 4));
  return (
    <div className="max-h-[220px] overflow-hidden rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)]" data-testid="viewer-sheet">
      <table className="w-full table-fixed border-collapse text-[12px]">
        <tbody>
          {shown.map((row, r) => (
            <tr key={r} className="border-b border-[var(--line)] last:border-0">
              {row.map((cell, c) => (
                <td key={c} className={`truncate px-2 py-1 ${r === 0 ? 'font-semibold text-[var(--ink)]' : 'text-[var(--ink-2)]'}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Grid({ rows, header, label }: { rows: string[][]; header: string[] | null; label: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  const columns = Math.max(1, header?.length ?? 0, ...rows.map((row) => row.length));
  const first = header ? 2 : 1; // the row number of the first data row
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => ROW_HEIGHT, overscan: 12 });
  const width = GUTTER + columns * COLUMN_WIDTH;

  return (
    <div ref={scroller} role="grid" aria-label={label} aria-rowcount={rows.length + 1} aria-colcount={columns} tabIndex={0} className="min-h-0 flex-1 overflow-auto text-[13px]">
      <div style={{ width, minWidth: '100%' }}>
        <div role="row" className="sticky top-0 z-10 flex h-[30px] border-b border-[var(--line-2)] bg-[var(--paper-2)] text-[12px] font-medium text-[var(--ink-2)]">
          <div role="columnheader" aria-label="Row" style={{ width: GUTTER }} className="sticky left-0 flex-none bg-[var(--paper-2)]" />
          {Array.from({ length: columns }, (_, c) => (
            <div key={c} role="columnheader" style={{ width: COLUMN_WIDTH }} className="flex-none truncate border-l border-[var(--line)] px-2 py-1.5">
              {header ? (header[c] ?? '') : columnLetters(c)}
            </div>
          ))}
        </div>
        <div className="relative" style={{ height: virtual.getTotalSize() }}>
          {virtual.getVirtualItems().map((row) => (
            <div key={row.key} role="row" aria-rowindex={row.index + 2} className="absolute left-0 flex w-full border-b border-[var(--line)]" style={{ top: row.start, height: ROW_HEIGHT }}>
              <div style={{ width: GUTTER }} className="sticky left-0 flex-none bg-[var(--paper-2)] px-2 py-1.5 text-right text-[12px] tabular-nums text-[var(--ink-2)]">
                {row.index + first}
              </div>
              {Array.from({ length: columns }, (_, c) => (
                <div key={c} role="gridcell" style={{ width: COLUMN_WIDTH }} className="flex-none truncate border-l border-[var(--line)] px-2 py-1.5 text-[var(--ink)]">
                  {rows[row.index]?.[c] ?? ''}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
