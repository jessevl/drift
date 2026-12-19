/**
 * @file slashGroups.test.ts
 * @description Tests the slash menu's group labels (only while nothing is typed) and the blocks' aliases and groups.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { BLOCK_OPTIONS } from '../shared/menu/actionMenuData';
import { headingsFor } from './slashGroups';

describe('headingsFor', () => {
  it('names each group once when not searching', () => {
    expect(headingsFor(['A', 'A', 'B', 'B', 'C'], false)).toEqual(['A', null, 'B', null, 'C']);
  });

  it('names no group while searching', () => {
    expect(headingsFor(['A', 'A', 'B'], true)).toEqual([null, null, null]);
  });
});

describe('block aliases', () => {
  it('lets h1, h2, h3, todo, hr and img find their blocks', () => {
    const byAlias = (alias: string) => BLOCK_OPTIONS.find((option) => option.aliases?.includes(alias))?.type;
    expect([byAlias('h1'), byAlias('h2'), byAlias('h3'), byAlias('todo'), byAlias('hr'), byAlias('img'), byAlias('ol'), byAlias('checkbox')]).toEqual(['HeadingOne', 'HeadingTwo', 'HeadingThree', 'TodoList', 'Divider', 'Image', 'NumberedList', 'TodoList']);
  });

  it('uses the groups Text, Lists, Blocks, Media and Embeds', () => {
    expect([...new Set(BLOCK_OPTIONS.map((option) => option.group))]).toEqual(['Text', 'Lists', 'Blocks', 'Media', 'Embeds']);
  });
});
