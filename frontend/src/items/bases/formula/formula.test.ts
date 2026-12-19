/**
 * @file formula.test.ts
 * @description Runs the shared conformance vectors (shared/formula-vectors.json) that the Go evaluator also passes: values, error codes, related rows and result types. Also checks that the function library and the generated manifest list the same names, the reference extractor, the loose tokenizer, error positions and hostile input.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FORMULA_FUNCTIONS } from '@/generated/formulaFunctions';
import { runFormula, type Env } from './evaluate';
import { FUNCTIONS } from './funcs';
import { FormulaSyntaxError, bareRefs, parse, refsOf, tokenize, tokenizeLoose, usesNow } from './parse';
import { infer, stored, typeOfValue } from './types';
import { date, errCode, fromJson, isErr, list, row, toJson, type V } from './value';

interface Vectors {
  now: string;
  fields: Record<string, unknown>;
  related: Record<string, Record<string, unknown>>;
  cases: { f: string; expect?: unknown; error?: string }[];
  types: { f: string; expect: string }[];
}

const vectors = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../../shared/formula-vectors.json'), 'utf8')) as Vectors;

function fieldValue(raw: unknown): V {
  if (typeof raw === 'object' && raw !== null && '$date' in raw) {
    const d = (raw as { $date: string | { start: string; end?: string } }).$date;
    return typeof d === 'string' ? date(d) : date(d.start, d.end);
  }
  if (typeof raw === 'object' && raw !== null && '$rows' in raw) return list((raw as { $rows: string[] }).$rows.map((id) => row('related', id)));
  return fromJson(raw);
}

const fields = new Map(Object.entries(vectors.fields).map(([k, v]) => [k, fieldValue(v)]));
const env: Env = {
  now: Date.parse(vectors.now),
  ref: (name: string) => fields.get(name),
  member: (r, name) => {
    const cells = r.base === 'related' ? vectors.related[r.s] : undefined;
    return cells && name in cells ? fieldValue(cells[name]) : undefined;
  },
};

function same(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  return JSON.stringify(a) === JSON.stringify(b);
}

describe('formula vectors', () => {
  for (const c of vectors.cases) {
    it(c.f === '' ? '(empty formula)' : c.f, () => {
      const got = runFormula(c.f, env);
      if (c.error) {
        expect(isErr(got) ? errCode(got) : `no error: ${JSON.stringify(toJson(got))}`).toBe(c.error);
        return;
      }
      expect(isErr(got) ? `error: ${got.e}` : 'ok').toBe('ok');
      const want = c.expect === undefined ? null : c.expect;
      expect(same(toJson(got), want), `${JSON.stringify(toJson(got))} vs ${JSON.stringify(want)}`).toBe(true);
    });
  }
});

describe('result type vectors', () => {
  const types = new Map([...fields].map(([k, v]) => [k, typeOfValue(v)]));
  for (const c of vectors.types) {
    it(c.f, () => {
      expect(stored(infer(parse(c.f), (name) => types.get(name)))).toBe(c.expect);
    });
  }
});

describe('function manifest', () => {
  it('lists exactly the functions the engine has', () => {
    const listed = new Set(FORMULA_FUNCTIONS.flatMap((s) => [s.name, ...s.aliases].map((n) => n.toLowerCase())));
    expect([...listed].filter((n) => !FUNCTIONS[n])).toEqual([]);
    expect(Object.keys(FUNCTIONS).filter((n) => !listed.has(n))).toEqual([]);
  });
});

describe('formula parsing', () => {
  it('lists references once, in order, without lambda parameters or let names', () => {
    expect(refsOf(parse('if({A} > {B}, map({Tags}, x => x & {A}), {Odd Name})'))).toEqual(['A', 'B', 'Tags', 'Odd Name']);
    expect(refsOf(parse('let(x, {A}, map({B}, y => y + x + Price)) + today()'))).toEqual(['A', 'B', 'Price']);
    expect(refsOf(parse('{Orders}.filter(o => o.Paid).sum(o => o.Amount)'))).toEqual(['Orders']);
  });

  it('finds bare field names with their offsets and tells volatile formulas', () => {
    const n = parse('Price * 2 + map({Tags}, t => len(t))');
    expect(bareRefs(n)).toEqual([{ name: 'Price', start: 0, end: 5 }]);
    expect(usesNow(n)).toBe(false);
    expect(usesNow(parse('dateAdd(today(), 1, "day")'))).toBe(true);
  });

  it('tokenizes with offsets for highlighting', () => {
    const toks = tokenize('{Qty} * 2');
    expect(toks.map((t) => [t.kind, t.start, t.end])).toEqual([
      ['ref', 0, 5],
      ['op', 6, 7],
      ['num', 8, 9],
      ['eof', 9, 9],
    ]);
  });

  it('keeps tokenizing through an unclosed text and a stray character when loose', () => {
    expect(tokenizeLoose('upper("abc').map((t) => t.kind)).toEqual(['ident', 'op', 'str', 'eof']);
    expect(tokenizeLoose('1 $ 2').map((t) => t.kind)).toEqual(['num', 'bad', 'num', 'eof']);
  });

  it('reports where a syntax error is', () => {
    const at = (src: string): [number, number] => {
      try {
        parse(src);
      } catch (e) {
        if (e instanceof FormulaSyntaxError) return [e.start, e.end];
      }
      return [-1, -1];
    };
    expect(at('1 + )')).toEqual([4, 5]);
    expect(at('"abc')).toEqual([0, 4]);
    expect(at('sum(1, 2')[0]).toBe(8);
  });

  it('survives hostile input without throwing', () => {
    expect(isErr(runFormula('('.repeat(500) + '1' + ')'.repeat(500), env))).toBe(true);
    expect(isErr(runFormula('repeat("abc", 100000000)', env))).toBe(true);
    expect(isErr(runFormula('regexTest("a", "(")', env))).toBe(true);
    expect(isErr(runFormula('1 $ 2', env))).toBe(true);
  });

  it('reads today in the base time zone and now in UTC', () => {
    const late = Date.parse('2026-10-19T23:30:00Z');
    expect(toJson(runFormula('today()', { now: late, zone: 'Asia/Tokyo' }))).toBe('2026-10-20');
    expect(toJson(runFormula('today()', { now: late }))).toBe('2026-10-19');
    expect(toJson(runFormula('now()', { now: late, zone: 'Asia/Tokyo' }))).toBe('2026-10-19T23:30');
  });
});
