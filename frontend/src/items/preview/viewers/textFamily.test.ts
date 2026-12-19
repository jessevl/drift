/**
 * @file textFamily.test.ts
 * @description Tests the pure helpers of the text-family viewers: delimiter detection and CSV parsing, the extension to language table, and JSON pretty-printing and folding ranges.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { detectDelimiter, parseDelimited } from './delimited';
import { deepFoldRanges, prettyIfMinified } from './jsonView';
import { languageKeyFor } from './languageMap';

describe('detectDelimiter', () => {
  it('finds comma, semicolon, tab and pipe', () => {
    expect(detectDelimiter('a,b,c\n1,2,3\n4,5,6')).toBe(',');
    expect(detectDelimiter('a;b;c\n1;2;3\n4;5;6')).toBe(';');
    expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t');
    expect(detectDelimiter('a|b|c\n1|2|3')).toBe('|');
  });

  it('prefers the consistent delimiter over one that appears in text', () => {
    expect(detectDelimiter('name;note\nAnn;likes a, b, c, d\nBo;plain')).toBe(';');
  });

  it('ignores delimiters inside quotes', () => {
    expect(detectDelimiter('"a,b";"c,d"\n"1,2";"3,4"')).toBe(';');
  });

  it('defaults to comma, or tab for a .tsv name, when no line has a delimiter', () => {
    expect(detectDelimiter('hello\nworld')).toBe(',');
    expect(detectDelimiter('hello\nworld', 'x.tsv')).toBe('\t');
  });
});

describe('parseDelimited', () => {
  it('handles quotes, doubled quotes and embedded newlines', () => {
    const { rows, total } = parseDelimited('a,"b,1","say ""hi"""\n"x\ny",2,3\r\n', ',', 100);
    expect(rows).toEqual([['a', 'b,1', 'say "hi"'], ['x\ny', '2', '3']]);
    expect(total).toBe(2);
  });

  it('keeps only maxRows rows but counts all of them', () => {
    const text = Array.from({ length: 50 }, (_, i) => `${i},v`).join('\n') + '\n';
    const { rows, total } = parseDelimited(text, ',', 10);
    expect(rows).toHaveLength(10);
    expect(total).toBe(50);
  });

  it('keeps an unterminated last row and empty fields', () => {
    expect(parseDelimited('a,,c\n1,2', ',', 5).rows).toEqual([['a', '', 'c'], ['1', '2']]);
  });
});

describe('languageKeyFor', () => {
  it('maps the added languages', () => {
    expect(languageKeyFor('main.rs')).toBe('rust');
    expect(languageKeyFor('main.go')).toBe('go');
    expect(languageKeyFor('A.java')).toBe('java');
    expect(languageKeyFor('x.hpp')).toBe('cpp');
    expect(languageKeyFor('q.SQL')).toBe('sql');
    expect(languageKeyFor('ci.yml')).toBe('yaml');
    expect(languageKeyFor('i.php')).toBe('php');
    expect(languageKeyFor('a.scss')).toBe('sass');
    expect(languageKeyFor('run.sh')).toBe('shell');
    expect(languageKeyFor('Cargo.toml')).toBe('toml');
    expect(languageKeyFor('Dockerfile')).toBe('dockerfile');
    expect(languageKeyFor('a.kt')).toBe('kotlin');
    expect(languageKeyFor('x.patch')).toBe('diff');
  });

  it('keeps the existing ones and returns null for unknown names', () => {
    expect(languageKeyFor('a.tsx')).toBe('tsx');
    expect(languageKeyFor('a.py')).toBe('python');
    expect(languageKeyFor('notes.txt')).toBeNull();
    expect(languageKeyFor('README')).toBeNull();
  });
});

describe('prettyIfMinified', () => {
  it('pretty-prints one long valid line', () => {
    const text = JSON.stringify({ items: Array.from({ length: 30 }, (_, i) => ({ id: i })) });
    expect(text.length).toBeGreaterThan(200);
    expect(prettyIfMinified(text)).toContain('\n  "items": [');
  });

  it('leaves short, multi-line and invalid text alone', () => {
    expect(prettyIfMinified('{"a":1}')).toBeNull();
    expect(prettyIfMinified(`{"a":"${'x'.repeat(300)}",\n"b":1}`)).toBeNull();
    expect(prettyIfMinified(`{"a":"${'x'.repeat(300)}"`)).toBeNull();
  });
});

describe('deepFoldRanges', () => {
  it('returns the multi-line blocks at nesting level 3, ignoring brackets inside strings', () => {
    const text = ['{', '  "a": {', '    "b": {', '      "c": "}{",', '      "d": 1', '    },', '    "e": [1]', '  }', '}'].join('\n');
    const ranges = deepFoldRanges(text);
    expect(ranges).toHaveLength(1);
    expect(text.slice(ranges[0]?.from, ranges[0]?.to)).toContain('"d": 1');
  });

  it('returns nothing for shallow documents', () => {
    expect(deepFoldRanges('{\n"a": 1\n}')).toEqual([]);
  });
});
