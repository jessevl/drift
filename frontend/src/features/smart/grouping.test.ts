/**
 * @file grouping.test.ts
 * @description Grouping of result rows: headers in order of first appearance, folders by name, days.
 */
import { describe, expect, it } from 'vitest';
import type { SmartRow } from '@/api/smartApi';
import { makeItem } from '@/test-utils/items';
import { groupRows } from './grouping';

const item = (id: string, name: string, parent = '', updated = '2026-10-13 10:00:00.000Z'): SmartRow => ({ kind: 'item', why: '', item: makeItem({ id, name, type: 'file', mime: 'application/pdf', parent, updated }) });
const list = (id: string, parent = ''): SmartRow => ({ kind: 'item', why: '', item: makeItem({ id, name: `${id}.dtasks`, type: 'tasks', parent, updated: '2026-10-14 10:00:00.000Z' }) });

const ctx = { byId: { house: { id: 'house', name: 'House', parent: '' } } };

describe('groupRows', () => {
  const rows = [list('chores', 'house'), item('f', 'invoice.pdf', 'house'), list('inbox'), item('g', 'old.pdf', '', '2026-10-01 10:00:00.000Z')];
  const labels = (groupBy: Parameters<typeof groupRows>[1]) => groupRows(rows, groupBy, ctx).map((e) => (e.type === 'head' ? `# ${e.label}` : e.row.item.id));

  it('adds no headers for none, and none for due (items have no due date)', () => {
    expect(labels('none')).toEqual(['chores', 'f', 'inbox', 'g']);
    expect(labels('due')).toEqual(['chores', 'f', 'inbox', 'g']);
  });

  it('groups by kind in order of first appearance', () => {
    expect(labels('kind')).toEqual(['# Task list', 'chores', 'inbox', '# PDF', 'f', 'g']);
  });

  it('groups by the folder an item is in', () => {
    expect(labels('folder')).toEqual(['# House', 'chores', 'f', '# Drive', 'inbox', 'g']);
  });

  it('groups by day', () => {
    expect(labels('day')).toEqual(['# 2026-10-14', 'chores', 'inbox', '# 2026-10-13', 'f', '# 2026-10-01', 'g']);
  });
});
