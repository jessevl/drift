/**
 * @file slashFuzzy.test.ts
 * @description Tests the slash menu's matching: exact alias before prefix before word start before subsequence, and the letters that light up.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { BLOCK_OPTIONS } from '../shared/menu/actionMenuData';
import { matchBlock, rankBlocks, RANK } from './slashFuzzy';

describe('matchBlock', () => {
  it('ranks exact, prefix, word start and subsequence in that order', () => {
    expect(matchBlock('callout', 'Callout', [])?.rank).toBe(RANK.exact);
    expect(matchBlock('call', 'Callout', [])?.rank).toBe(RANK.prefix);
    expect(matchBlock('list', 'Bulleted list', [])?.rank).toBe(RANK.wordStart);
    expect(matchBlock('tbl', 'Table', [])?.rank).toBe(RANK.subsequence);
    expect(matchBlock('zzz', 'Table', ['grid'])).toBeNull();
  });

  it('lets an exact alias beat a prefix of the name and still lights the name letters', () => {
    const match = matchBlock('h2', 'Heading 2', ['h2', 'heading2']);
    expect(match?.rank).toBe(RANK.exact);
    expect(match?.positions).toEqual([0, 8]);
  });

  it('matches everything for an empty query, with nothing lit', () => {
    expect(matchBlock('  ', 'Text', [])).toEqual({ rank: RANK.exact, positions: [] });
  });
});

describe('rankBlocks over the real blocks', () => {
  const first = (query: string) => rankBlocks(query, BLOCK_OPTIONS).map((r) => r.block.type);

  it('puts Heading 2 first for h2', () => {
    expect(first('h2')[0]).toBe('HeadingTwo');
  });

  it('finds Table by a subsequence and by an alias', () => {
    expect(first('tbl')).toContain('AdvancedTable');
    expect(first('spreadsheet')[0]).toBe('AdvancedTable');
  });

  it('keeps the given order among equal ranks', () => {
    const types = first('');
    expect(types).toEqual(BLOCK_OPTIONS.map((b) => b.type));
  });
});
