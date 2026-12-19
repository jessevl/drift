/**
 * @file workbookXml.ts
 * @description What SheetJS Community leaves out of an XLSX sheet, read from the workbook's own XML: list validations (a cell's dropdown, which becomes a select field's options) and Excel Tables (a named range with its own header, which can be imported on its own). The zip is opened with the reader SheetJS bundles (`XLSX.CFB`); there is no other dependency.
 * Used by: the import session (in the worker).
 *
 * The XML is read with patterns, not a DOM (a worker has no DOMParser): validations and table parts are small, flat
 * elements whose attributes are all this needs.
 */
import * as XLSX from 'xlsx';
import { colIndex } from './excelFormula';

/** A list validation: the cells it covers (`sqref`), and its values written inline or the range that holds them. */
export interface ListValidation {
  sqref: string;
  list?: string[];
  range?: { sheet?: string; ref: string };
}

export interface ExcelTable {
  name: string;
  /** A1 range, the header row included when `header` is true. */
  ref: string;
  header: boolean;
}

export interface SheetExtras {
  validations: ListValidation[];
  tables: ExcelTable[];
}

const NONE: SheetExtras = { validations: [], tables: [] };

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s: string) => s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => (e.startsWith('#x') ? String.fromCodePoint(parseInt(e.slice(2), 16)) : e.startsWith('#') ? String.fromCodePoint(Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? '')));
const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? unescape(m[1] as string) : undefined;
};

type Zip = ReturnType<typeof XLSX.CFB.read>;

function fileText(zip: Zip, path: string): string | null {
  const entry = XLSX.CFB.find(zip, `/${path.replace(/^\//, '')}`);
  if (!entry?.content) return null;
  return new TextDecoder().decode(entry.content as Uint8Array);
}

/** Resolves a relationship target against the folder of the part that names it. */
function resolvePath(from: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = from.split('/').slice(0, -1);
  for (const piece of target.split('/')) {
    if (piece === '..') parts.pop();
    else if (piece !== '.') parts.push(piece);
  }
  return parts.join('/');
}

function relationships(zip: Zip, part: string): Map<string, { type: string; target: string }> {
  const folder = part.split('/').slice(0, -1).join('/');
  const name = part.split('/').pop() ?? '';
  const xml = fileText(zip, `${folder}/_rels/${name}.rels`) ?? '';
  const out = new Map<string, { type: string; target: string }>();
  for (const tag of xml.match(/<Relationship\b[^>]*>/g) ?? []) {
    const id = attr(tag, 'Id');
    const target = attr(tag, 'Target');
    if (id && target) out.set(id, { type: attr(tag, 'Type') ?? '', target: resolvePath(part, target) });
  }
  return out;
}

/** A validation's formula as a list: `"Open,Closed"` inline, or a range (`$H$2:$H$5`, `Lists!$A$1:$A$4`). */
function listOf(formula: string, sqref: string): ListValidation | null {
  const text = unescape(formula).trim();
  if (/^".*"$/s.test(text)) return { sqref, list: text.slice(1, -1).split(',').map((v) => v.trim()).filter((v) => v !== '') };
  const m = /^(?:'((?:[^']|'')+)'|([A-Za-z0-9_.]+))?!?(\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?)$/.exec(text.replace(/^=/, ''));
  if (!m) return null; // a named range or a formula: not followed
  const sheet = m[1]?.replace(/''/g, "'") ?? m[2];
  return { sqref, range: { ...(sheet ? { sheet } : {}), ref: (m[3] as string).replace(/\$/g, '') } };
}

/** Reads the list validations and Excel Tables of one sheet. Anything unreadable gives none rather than an error. */
export function readSheetExtras(bytes: ArrayBuffer, sheetName: string): SheetExtras {
  let zip: Zip;
  try {
    zip = XLSX.CFB.read(new Uint8Array(bytes), { type: 'array' });
  } catch {
    return NONE;
  }
  const book = fileText(zip, 'xl/workbook.xml');
  if (!book) return NONE; // not an XLSX (XLS, ODS)
  const sheetTag = (book.match(/<sheet\b[^>]*>/g) ?? []).find((tag) => attr(tag, 'name') === sheetName);
  const rid = sheetTag ? attr(sheetTag, 'r:id') : undefined;
  const sheetPath = rid ? relationships(zip, 'xl/workbook.xml').get(rid)?.target : undefined;
  const xml = sheetPath ? fileText(zip, sheetPath) : null;
  if (!sheetPath || !xml) return NONE;

  const validations: ListValidation[] = [];
  for (const block of xml.match(/<dataValidation\b[^>]*>[\s\S]*?<\/dataValidation>/g) ?? []) {
    const open = /<dataValidation\b[^>]*>/.exec(block)?.[0] ?? '';
    if (attr(open, 'type') !== 'list') continue;
    const formula = /<formula1>([\s\S]*?)<\/formula1>/.exec(block)?.[1];
    const found = formula ? listOf(formula, attr(open, 'sqref') ?? '') : null;
    if (found) validations.push(found);
  }
  // Newer Excel writes lists that point at another sheet in an extension block.
  for (const block of xml.match(/<x14:dataValidation\b[^>]*>[\s\S]*?<\/x14:dataValidation>/g) ?? []) {
    const open = /<x14:dataValidation\b[^>]*>/.exec(block)?.[0] ?? '';
    if (attr(open, 'type') !== 'list') continue;
    const formula = /<x14:formula1>\s*<xm:f>([\s\S]*?)<\/xm:f>/.exec(block)?.[1];
    const sqref = /<xm:sqref>([\s\S]*?)<\/xm:sqref>/.exec(block)?.[1] ?? '';
    const found = formula ? listOf(formula, sqref) : null;
    if (found) validations.push(found);
  }

  const tables: ExcelTable[] = [];
  const rels = relationships(zip, sheetPath);
  for (const part of xml.match(/<tablePart\b[^>]*>/g) ?? []) {
    const target = rels.get(attr(part, 'r:id') ?? '')?.target;
    const tableXml = target ? fileText(zip, target) : null;
    const tag = tableXml ? /<table\b[^>]*>/.exec(tableXml)?.[0] : undefined;
    const ref = tag ? attr(tag, 'ref') : undefined;
    if (!tag || !ref) continue;
    tables.push({ name: attr(tag, 'displayName') ?? attr(tag, 'name') ?? 'Table', ref, header: attr(tag, 'headerRowCount') !== '0' });
  }
  return { validations, tables };
}

/** The 0-based columns an sqref ("C2:C100 E2") covers. */
export function sqrefColumns(sqref: string): number[] {
  const out = new Set<number>();
  for (const part of sqref.trim().split(/\s+/)) {
    const m = /^\$?([A-Z]{1,3})\$?\d*(?::\$?([A-Z]{1,3})\$?\d*)?$/.exec(part);
    if (!m) continue;
    const from = colIndex(m[1] as string);
    const to = m[2] ? colIndex(m[2]) : from;
    for (let c = Math.min(from, to); c <= Math.max(from, to); c++) out.add(c);
  }
  return [...out];
}
