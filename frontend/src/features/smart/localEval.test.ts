/**
 * @file localEval.test.ts
 * @description Runs the cases of shared/smart-conformance.json through the offline evaluator: the same dataset, clock, time zone and documents the Go engine runs, with the same expected ids; documents that touch lazy file data must be declined as server-only.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { legacyTaskNotice, readSmartDoc } from '@/items/smartDoc';
import { canEvaluateLocally, evaluateLocal, type LocalData } from './localEval';

interface Conformance {
  now: string;
  timezone: string;
  user: string;
  dataset: {
    items: LocalData['items'];
    state: Array<{ item: string; starred: boolean; lastOpened: string }>;
  };
  cases: Array<{ name: string; doc: unknown; expected: string[] | 'server-only' }>;
}

const fixture = JSON.parse(readFileSync(resolve(process.cwd(), '../shared/smart-conformance.json'), 'utf8')) as Conformance;
const data: LocalData = {
  items: fixture.dataset.items,
  state: Object.fromEntries(fixture.dataset.state.map((s) => [s.item, { starred: s.starred, lastOpened: s.lastOpened }])),
};
const ctx = { user: fixture.user, now: new Date(fixture.now), timezone: fixture.timezone };

describe('evaluateLocal against the shared conformance cases', () => {
  it('has a good number of cases', () => {
    expect(fixture.cases.length).toBeGreaterThanOrEqual(30);
  });

  it.each(fixture.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const doc = readSmartDoc(c.doc);
    expect(doc).not.toBeNull();
    if (!doc) return;
    const result = evaluateLocal(doc, data, ctx);
    if (c.expected === 'server-only') {
      expect(result).toEqual({ serverOnly: true });
      expect(canEvaluateLocally(doc)).toBe(false);
      return;
    }
    expect(result.serverOnly).toBe(false);
    if (result.serverOnly) return;
    expect([...result.ids].sort()).toEqual([...c.expected].sort());
  });
});

describe('the week start preference', () => {
  it('moves the start of "this week" to Sunday', () => {
    const doc = readSmartDoc({
      version: 1,
      show: ['page'],
      scope: { kind: 'workspace' },
      root: { op: 'all', rules: [{ field: 'modified', op: 'is_this_week' }] },
      display: { view: 'list', groupBy: 'none', sortBy: 'modified', sortDir: 'asc' },
      placement: { sidebar: true, rail: false, home: false, today: false, badge: 'quiet' },
    });
    if (!doc) throw new Error('document');
    const sundayNote = { id: 'sun', type: 'page', name: 'Sunday', parent: '', path: '/', tags: [], created: '2026-10-01 10:00:00.000Z', updated: '2026-10-11 20:00:00.000Z', createdBy: 'u1', updatedBy: 'u1' };
    const sunday = { ...data, items: [...data.items, sundayNote] };
    const monday = evaluateLocal(doc, sunday, ctx);
    const sundayWeek = evaluateLocal(doc, sunday, { ...ctx, weekStartsSunday: true });
    expect(monday.serverOnly === false && monday.ids).toEqual(['plan', 'notes']);
    expect(sundayWeek.serverOnly === false && [...sundayWeek.ids].sort()).toEqual(['notes', 'plan', 'sun']);
  });
});

describe('a stored document with task rules', () => {
  it('opens without its task rules, and a tasks-only folder shows nothing', () => {
    const base = { version: 1, scope: { kind: 'workspace' }, display: { view: 'list', groupBy: 'due', sortBy: 'due', sortDir: 'asc' }, placement: { sidebar: true, rail: false, home: false, today: false, badge: 'quiet' } };
    const mixed = readSmartDoc({ ...base, show: ['task', 'page'], root: { op: 'all', rules: [{ field: 'assignee', op: 'is', value: ['me'] }, { op: 'any', rules: [{ field: 'due', op: 'is_today' }, { field: 'tag', op: 'has_any', value: ['tax'] }] }] } });
    expect(mixed?.show).toEqual(['page']);
    expect(mixed?.root.rules).toEqual([{ op: 'any', rules: [{ field: 'tag', op: 'has_any', value: ['tax'] }] }]);
    expect(mixed?.display).toMatchObject({ groupBy: 'none', sortBy: 'modified' });
    expect(mixed && legacyTaskNotice(mixed)).toBe('moved');
    const tasksOnly = readSmartDoc({ ...base, show: ['task'], root: { op: 'all', rules: [{ field: 'status', op: 'is', value: 'open' }] } });
    expect(tasksOnly && legacyTaskNotice(tasksOnly)).toBe('empty');
    expect(tasksOnly && evaluateLocal(tasksOnly, data, ctx)).toEqual({ serverOnly: false, ids: [] });
    // A records folder keeps its due sort: that is a date field of its bases.
    const records = readSmartDoc({ ...base, show: ['row'], root: { op: 'all', rules: [] } });
    expect(records?.display).toMatchObject({ groupBy: 'due', sortBy: 'due' });
    expect(records && legacyTaskNotice(records)).toBeNull();
    // A copy is a plain document.
    expect(mixed && legacyTaskNotice({ ...mixed })).toBeNull();
  });
});
