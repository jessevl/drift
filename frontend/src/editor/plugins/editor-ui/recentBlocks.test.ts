/**
 * @file recentBlocks.test.ts
 * @description Tests the slash menu's recently used blocks: recording a use (newest first, no repeats, limited), the "Recent" group first in order of use, and the browser store reading damaged data as empty.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from 'vitest';
import { RECENT_GROUP, RECENT_LIMIT, readRecent, recentFirst, recordUse, writeRecent } from './recentBlocks';

const options = [
  { type: 'Paragraph', group: 'Basic blocks' },
  { type: 'HeadingOne', group: 'Basic blocks' },
  { type: 'TodoList', group: 'Basic blocks' },
  { type: 'Callout', group: 'Content' },
];

afterEach(() => localStorage.clear());

describe('recordUse', () => {
  it('puts the block first and drops an earlier use of it', () => {
    expect(recordUse(['Callout', 'TodoList'], 'TodoList')).toEqual(['TodoList', 'Callout']);
  });

  it('keeps the list short', () => {
    let recent: string[] = [];
    for (const type of ['a', 'b', 'c', 'd', 'e', 'f']) recent = recordUse(recent, type);
    expect(recent).toEqual(['f', 'e', 'd', 'c'].slice(0, RECENT_LIMIT));
  });
});

describe('recentFirst', () => {
  it('moves the recently used blocks to a Recent group, newest first, and lists the rest as before', () => {
    const ordered = recentFirst(options, ['Callout', 'HeadingOne']);
    expect(ordered.map((o) => `${o.group}:${o.type}`)).toEqual([`${RECENT_GROUP}:Callout`, `${RECENT_GROUP}:HeadingOne`, 'Basic blocks:Paragraph', 'Basic blocks:TodoList']);
  });

  it('skips a block that is no longer offered, and changes nothing without history', () => {
    expect(recentFirst(options, ['Gone']).map((o) => o.type)).toEqual(options.map((o) => o.type));
    expect(recentFirst(options, [])).toEqual(options);
  });

  it('tells options of one type apart by a key', () => {
    const entries = [
      { type: 'Embed', key: 'Embed', group: 'Embeds' },
      { type: 'Embed', key: 'Embed:Database', group: 'Embeds' },
    ];
    expect(recentFirst(entries, ['Embed:Database'], (entry) => entry.key).map((o) => `${o.group}:${o.key}`)).toEqual([`${RECENT_GROUP}:Embed:Database`, 'Embeds:Embed']);
  });
});

describe('the browser store', () => {
  it('round-trips the list', () => {
    writeRecent(['TodoList', 'Callout']);
    expect(readRecent()).toEqual(['TodoList', 'Callout']);
  });

  it('reads damaged data as empty', () => {
    localStorage.setItem('drift-slash-recent', '{not json');
    expect(readRecent()).toEqual([]);
    localStorage.setItem('drift-slash-recent', '{"a":1}');
    expect(readRecent()).toEqual([]);
  });
});
