/**
 * @file tabular.ts
 * @description Reading a file or pasted text into a table of cells: delimiter detection, an RFC 4180 CSV/TSV parser, JSON arrays of objects, text encodings, and header handling (which row names the columns). Workbooks are read by `workbook.ts`.
 * Used by: the import session (in the worker) and the wizard.
 *
 * Everything here is synchronous and pure. Cells stay strings for text files and keep their type (number, boolean, ISO
 * date text) for workbooks and JSON, so type detection sees what the file said.
 */

export type RawCell = string | number | boolean | null;

export interface Table {
  headers: string[];
  rows: RawCell[][];
  /** Hyperlink targets of workbook cells, by column and then data row. */
  links?: Record<number, Record<number, string>>;
  /** Workbook error cells (#N/A, #REF!) by data row and column; their value is empty. */
  errors?: CellError[];
}

export interface CellError {
  row: number;
  col: number;
  text: string;
}

export const DELIMITERS = [
  { id: ',', label: 'Comma' },
  { id: '\t', label: 'Tab' },
  { id: ';', label: 'Semicolon' },
  { id: '|', label: 'Pipe' },
] as const;
export type Delimiter = (typeof DELIMITERS)[number]['id'];

export const ENCODINGS = [
  { id: 'utf-8', label: 'UTF-8' },
  { id: 'windows-1252', label: 'Western (Windows-1252)' },
  { id: 'utf-16le', label: 'UTF-16' },
] as const;
export type Encoding = (typeof ENCODINGS)[number]['id'];

/** Decodes bytes. UTF-8 is tried strictly first when asked for, so a Latin-1 file is offered as such instead of garbled. */
export function decodeBytes(bytes: ArrayBuffer, encoding: Encoding): string {
  return new TextDecoder(encoding).decode(bytes); // the decoder drops a byte order mark
}

/** The encoding to start with: UTF-8 if the bytes are valid UTF-8, else Windows-1252. */
export function guessEncoding(bytes: ArrayBuffer): Encoding {
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (head[0] === 0xff && head[1] === 0xfe) return 'utf-16le';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return 'utf-8';
  } catch {
    return 'windows-1252';
  }
}

/** The delimiter that splits the first lines into the most equal, largest number of columns. */
export function detectDelimiter(text: string): Delimiter {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '').slice(0, 8);
  let best: Delimiter = ',';
  let bestScore = 0;
  for (const { id } of DELIMITERS) {
    const counts = lines.map((line) => parseDelimited(line, id)[0]?.length ?? 1);
    const first = counts[0] ?? 1;
    if (first < 2) continue;
    const consistent = counts.filter((c) => c === first).length;
    const score = consistent * 100 + first;
    if (score > bestScore) {
      bestScore = score;
      best = id;
    }
  }
  return best;
}

/** Parses delimited text (RFC 4180: quotes, doubled quotes, line breaks inside quotes) into rows of strings. */
export function parseDelimited(text: string, delimiter: Delimiter): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let started = false; // whether the current row has any content, so a trailing newline adds no empty row
  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
    started = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') {
      quoted = true;
      started = true;
    } else if (ch === delimiter) {
      endField();
      started = true;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (started || field !== '') endRow(); // a blank line adds no row
    } else {
      field += ch;
      started = true;
    }
  }
  if (started || field !== '') endRow();
  return rows;
}

/**
 * Takes off the apostrophe our own export puts before text that starts like a formula (`'=SUM(A1)`), so a round trip
 * returns the text it started with. The export guards text starting with =, +, - or @ that is not a plain number
 * (bases/export.go csvSafe), so only that shape loses its apostrophe; `'-4` or `'hello` are what the person wrote.
 */
export function stripFormulaGuard(cell: string): string {
  if (!/^'[=+\-@]/.test(cell)) return cell;
  const rest = cell.slice(1);
  return /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$|^[-+]?(inf|infinity|nan)$/i.test(rest) ? cell : rest;
}

/** Reads a JSON array of objects (or of arrays) into a grid whose first row holds the keys. */
export function parseJsonGrid(text: string): RawCell[][] {
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error('The JSON must be an array of objects.');
  if (data.length > 0 && data.every((row) => Array.isArray(row))) return data.map((row: unknown[]) => row.map(jsonCell));
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const row of data) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) throw new Error('The JSON must be an array of objects.');
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
  }
  return [keys, ...data.map((row) => keys.map((key) => jsonCell((row as Record<string, unknown>)[key])))];
}

function jsonCell(value: unknown): RawCell {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value) && value.every((v) => typeof v === 'string' || typeof v === 'number')) return value.join(', ');
  return JSON.stringify(value);
}

/** Header names: trimmed, blanks named "Column N", repeats numbered ("Name", "Name 2"). */
export function headerNames(raw: RawCell[]): string[] {
  const used = new Map<string, number>();
  return raw.map((cell, i) => {
    let name = cell === null ? '' : String(cell).trim();
    if (name === '') name = `Column ${i + 1}`;
    const key = name.toLowerCase();
    const n = (used.get(key) ?? 0) + 1;
    used.set(key, n);
    return n === 1 ? name : `${name} ${n}`;
  });
}

/**
 * Makes a table of a grid: with a header row, row `headerRow` names the columns and the rows above it are left out;
 * without, the columns are "Column N" and every row from `headerRow` on is data. Short rows are padded.
 */
export function tableOf(grid: RawCell[][], hasHeader: boolean, headerRow = 0): Table {
  const rows = headerRow > 0 ? grid.slice(headerRow) : grid;
  const width = rows.reduce((w, row) => Math.max(w, row.length), 0);
  const padded = rows.map((row) => (row.length < width ? [...row, ...Array<RawCell>(width - row.length).fill(null)] : row));
  const [first, ...rest] = padded;
  if (!first) return { headers: [], rows: [] };
  if (hasHeader) return { headers: headerNames(first), rows: rest };
  return { headers: headerNames(first.map(() => null)), rows: padded };
}

/** Whether a row holds no value. */
export function isBlankRow(row: readonly RawCell[]): boolean {
  return row.every((c) => c === null || (typeof c === 'string' && c.trim() === ''));
}

/**
 * The row that most likely holds the column names: among the first rows, the first one with as many filled cells as
 * the fullest row, all of them text. A title or a note above the table ("Budget 2026", a blank line) is skipped.
 */
export function guessHeaderRow(grid: RawCell[][], scan = 20): number {
  const head = grid.slice(0, scan);
  const filled = head.map((row) => row.filter((c) => c !== null && String(c).trim() !== '').length);
  const most = Math.max(0, ...filled);
  if (most < 2) return 0;
  const index = head.findIndex((row, i) => (filled[i] ?? 0) === most && row.every((c) => c === null || typeof c === 'string'));
  return index === -1 ? 0 : index;
}

/** CSV/TSV text as a grid of cells; empty strings stay empty strings (the detector treats them as blank). */
export function gridOfText(text: string, delimiter: Delimiter): RawCell[][] {
  return parseDelimited(text, delimiter).map((row) => row.map(stripFormulaGuard));
}
