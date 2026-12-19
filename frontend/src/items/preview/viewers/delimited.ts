/**
 * @file delimited.ts
 * @description CSV and TSV reading without a spreadsheet library: the delimiter is detected from the first lines (comma, semicolon, tab or pipe), quoted fields may hold delimiters, quotes and newlines, and only the first rows are kept while all rows are counted.
 * Used by: SheetViewer.
 */

export type Delimiter = ',' | ';' | '\t' | '|';
const CANDIDATES: readonly Delimiter[] = [',', ';', '\t', '|'];

/** Counts a delimiter's occurrences outside quotes in a line. */
function countOutsideQuotes(line: string, delimiter: string): number {
  let inQuotes = false;
  let count = 0;
  for (const ch of line) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === delimiter && !inQuotes) count++;
  }
  return count;
}

/**
 * The delimiter of a text: the candidate that splits each of the first 5 non-empty lines into the same number (above one)
 * of fields, or failing that the one that occurs most. A `.tsv` name starts with a tab. Comma when nothing fits.
 */
export function detectDelimiter(text: string, name = ''): Delimiter {
  const lines = text.split(/\r\n|\n|\r/, 40).filter((line) => line.trim() !== '').slice(0, 5);
  let best: Delimiter = /\.tsv$/i.test(name) ? '\t' : ',';
  let bestScore = 0;
  for (const delimiter of CANDIDATES) {
    const counts = lines.map((line) => countOutsideQuotes(line, delimiter));
    const first = counts[0] ?? 0;
    if (first === 0) continue;
    const consistent = counts.every((c) => c === first);
    // Consistent columns across lines beat a delimiter that merely occurs often.
    const score = (consistent ? 1_000_000 : 0) + first;
    if (score > bestScore) {
      best = delimiter;
      bestScore = score;
    }
  }
  return best;
}

export interface Delimited {
  /** The first `maxRows` rows. */
  rows: string[][];
  /** All rows in the text. */
  total: number;
}

/** Parses delimited text (RFC 4180 quoting). Rows beyond `maxRows` are counted, not kept; a trailing empty line is not a row. */
export function parseDelimited(text: string, delimiter: Delimiter, maxRows: number, maxColumns = 200): Delimited {
  const rows: string[][] = [];
  let total = 0;
  let field = '';
  let row: string[] = [];
  let inQuotes = false;
  let touched = false;

  const endRow = () => {
    row.push(field);
    field = '';
    total++;
    if (rows.length < maxRows) rows.push(row.length > maxColumns ? row.slice(0, maxColumns) : row);
    row = [];
    touched = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') {
      inQuotes = true;
      touched = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
      touched = true;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else {
      field += ch;
      touched = true;
    }
  }
  if (touched || field !== '' || row.length > 0) endRow();
  return { rows, total };
}
