/**
 * @file ReviewStep.tsx
 * @description The second step of the import wizard: how the file is read. The sheet (or several, as linked bases), an Excel Table of the sheet, the delimiter and encoding of a text file, which row holds the column names, whether merged cells are filled, a preview of the first rows and what the reader noticed (hidden rows, merged areas, error cells, formulas that come in as values).
 * Used by: the import wizard.
 */
import { Select } from '@frameer/components/ui';
import type { ReadResult } from './session';
import { DELIMITERS, ENCODINGS, type RawCell } from './tabular';
import type { OpenFile, ReadProgress, ReadSettings } from './useImportFile';
import { CONTROL } from './wizardStyles';


interface Props {
  file: OpenFile;
  settings: ReadSettings;
  onChange: (patch: Partial<ReadSettings>) => void;
  result: ReadResult | null;
  progress: ReadProgress | null;
  problem: string;
  /** Several sheets as linked bases (a new base only). */
  linkedSheets: string[] | null;
  onLinkedSheets?: (sheets: string[] | null) => void;
}

const show = (cell: RawCell | undefined) => (cell === null || cell === undefined ? '' : String(cell));

function rowLabel(row: RawCell[] | undefined): string {
  const text = (row ?? []).map(show).filter((t) => t.trim() !== '').slice(0, 3).join(', ');
  return text.length > 40 ? `${text.slice(0, 40)}…` : text || 'empty';
}

export function ReviewStep({ file, settings, onChange, result, progress, problem, linkedSheets, onLinkedSheets }: Props) {
  const sheets = file.opened.sheets;
  const linked = linkedSheets !== null;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-[var(--ink-2)]" role="status">
        {file.name}
        {result && !linked ? `: ${result.rows.toLocaleString()}${result.quick ? '+' : ''} rows, ${result.headers.length} columns` : ''}
        {progress ? ` · ${progress.stage}…` : ''}
      </p>
      {sheets.length > 1 && onLinkedSheets ? (
        <label className="flex items-center gap-1.5 text-[13px] text-[var(--ink)]">
          <input type="checkbox" className="accent-[var(--coral)]" checked={linked} onChange={(e) => onLinkedSheets(e.target.checked ? sheets.slice() : null)} /> Import several sheets as linked bases
        </label>
      ) : null}
      {linked ? (
        <fieldset className="flex flex-col gap-1 text-[13px] text-[var(--ink)]">
          <legend className="mb-1 text-xs font-medium text-[var(--ink-2)]">Sheets, one base each, in a new folder</legend>
          {sheets.map((s) => (
            <label key={s} className="flex items-center gap-1.5">
              <input type="checkbox" className="accent-[var(--coral)]" checked={linkedSheets.includes(s)} onChange={(e) => onLinkedSheets?.(e.target.checked ? [...linkedSheets, s] : linkedSheets.filter((x) => x !== s))} /> {s}
            </label>
          ))}
        </fieldset>
      ) : (
        <div className="flex flex-wrap items-end gap-3 text-xs text-[var(--ink-2)]">
          {file.kind === 'text' ? (
            <>
              <label className="flex flex-col gap-1">Delimiter
                <Select value={settings.delimiter} onChange={(v) => onChange({ delimiter: DELIMITERS.find((d) => d.id === v)?.id ?? ',' })} className={CONTROL}>
                  {DELIMITERS.map((d) => <Select.Option key={d.id} value={d.id}>{d.label}</Select.Option>)}
                </Select>
              </label>
              <label className="flex flex-col gap-1">Encoding
                <Select value={settings.encoding} onChange={(v) => onChange({ encoding: ENCODINGS.find((x) => x.id === v)?.id ?? 'utf-8' })} className={CONTROL}>
                  {ENCODINGS.map((x) => <Select.Option key={x.id} value={x.id}>{x.label}</Select.Option>)}
                </Select>
              </label>
            </>
          ) : null}
          {file.kind === 'xlsx' && sheets.length > 1 ? (
            <label className="flex flex-col gap-1">Sheet
              <Select value={settings.sheet} onChange={(v) => onChange({ sheet: v })} className={CONTROL}>
                {sheets.map((s) => <Select.Option key={s} value={s}>{s}</Select.Option>)}
              </Select>
            </label>
          ) : null}
          {result && result.tables.length > 0 ? (
            <label className="flex flex-col gap-1">Range
              <Select value={settings.table ?? ''} onChange={(v) => onChange({ table: v || undefined })} className={CONTROL}>
                <Select.Option value="">Whole sheet</Select.Option>
                {result.tables.map((t) => <Select.Option key={t.name} value={t.name}>{`Table ${t.name} (${t.ref})`}</Select.Option>)}
              </Select>
            </label>
          ) : null}
          {result && !settings.table && settings.hasHeader && result.head.length > 1 ? (
            <label className="flex flex-col gap-1">Header is
              <Select value={String(result.headerRow)} onChange={(v) => onChange({ headerRow: Number(v) })} className={`${CONTROL} max-w-64`}>
                {result.head.map((row, i) => <Select.Option key={i} value={String(i)}>{`Row ${result.firstSheetRow + i}: ${rowLabel(row)}`}</Select.Option>)}
              </Select>
            </label>
          ) : null}
          {!settings.table ? (
            <label className="flex items-center gap-1.5 pb-1.5 text-[13px] text-[var(--ink)]">
              <input type="checkbox" className="accent-[var(--coral)]" checked={settings.hasHeader} onChange={(e) => onChange({ hasHeader: e.target.checked })} /> First row is a header
            </label>
          ) : null}
          {file.kind === 'xlsx' ? (
            <label className="flex items-center gap-1.5 pb-1.5 text-[13px] text-[var(--ink)]">
              <input type="checkbox" className="accent-[var(--coral)]" checked={settings.fillMerged} onChange={(e) => onChange({ fillMerged: e.target.checked })} /> Fill merged cells
            </label>
          ) : null}
        </div>
      )}
      {problem ? <p role="alert" className="text-sm text-[var(--ink)]">{problem}</p> : null}
      {progress && progress.total > 1 ? <progress className="w-full" max={progress.total} value={progress.done} aria-label={progress.stage} /> : null}
      {result && !linked ? (
        <>
          <div className="max-h-[300px] overflow-auto rounded-md border border-[var(--line)]">
            <table className="w-full text-left text-xs" data-testid="import-preview">
              <thead className="sticky top-0 bg-[var(--paper-2)]">
                <tr>{result.headers.map((h, i) => <th key={i} scope="col" className="whitespace-nowrap px-2 py-1 font-medium text-[var(--ink)]">{h}</th>)}</tr>
              </thead>
              <tbody>
                {result.preview.map((row, r) => (
                  <tr key={r} className="border-t border-[var(--line)]">
                    {result.headers.map((_, c) => <td key={c} className="max-w-[200px] truncate whitespace-nowrap px-2 py-1 text-[var(--ink-2)]">{show(row[c])}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {result.notes.length > 0 ? (
            <ul className="list-disc pl-5 text-xs text-[var(--ink-2)]" data-testid="import-notes">
              {result.notes.slice(0, 8).map((n) => <li key={n}>{n}</li>)}
            </ul>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
