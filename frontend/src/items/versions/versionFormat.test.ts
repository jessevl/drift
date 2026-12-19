/**
 * @file versionFormat.test.ts
 * @description Tests the version list's words: relative day labels, the net character delta between neighbours, the version name in a sentence and the closest snapshot to a time.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { PageVersion } from '@/api/pageVersionsApi';
import { closestVersion, dayHeading, formatDelta, groupByDay, textDeltas, versionName, versionTime, withCurrentRow } from './versionFormat';

const NOW = new Date(2026, 9, 18, 15, 0, 0).getTime();
const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m, d, h, min).toISOString();

const version = (id: string, created: string, textLen: number, extra: Partial<PageVersion> = {}): PageVersion => ({
  id,
  created,
  createdBy: '',
  createdByName: '',
  editors: [],
  kind: 'auto',
  label: '',
  size: 1,
  blocks: 1,
  textLen,
  current: false,
  ...extra,
});

describe('versionTime', () => {
  it('names today and yesterday and otherwise gives the date', () => {
    expect(versionTime(at(2026, 9, 18, 14, 2), NOW)).toBe('Today 14:02');
    expect(versionTime(at(2026, 9, 17, 9, 5), NOW)).toBe('Yesterday 09:05');
    expect(versionTime(at(2026, 9, 12, 14, 2), NOW)).toBe('12 Oct, 14:02');
    expect(versionTime(at(2025, 9, 12, 14, 2), NOW)).toBe('12 Oct 2025');
  });
});

describe('textDeltas and formatDelta', () => {
  it('compares each version with the next older one and leaves the oldest out', () => {
    const list = [version('c', 'x', 150), version('b', 'x', 30), version('a', 'x', 30)];
    const deltas = textDeltas(list);
    expect(deltas.get('c')).toBe(120);
    expect(deltas.get('b')).toBe(0);
    expect(deltas.has('a')).toBe(false);
  });

  it('writes the sign and the unit', () => {
    expect(formatDelta(120)).toBe('+120 chars');
    expect(formatDelta(-30)).toBe('−30 chars');
    expect(formatDelta(1)).toBe('+1 char');
    expect(formatDelta(0)).toBe('No text change');
  });
});

describe('versionName and closestVersion', () => {
  it('prefers the label and falls back to the time', () => {
    expect(versionName({ label: 'Before review', created: at(2026, 9, 12, 14, 2) })).toBe('Before review');
    expect(versionName({ label: '', created: at(2026, 9, 12, 14, 2) })).toBe('12 Oct, 14:02');
  });

  it('finds the snapshot nearest to a time and ignores the current row', () => {
    const list = [version('current', at(2026, 9, 18, 15), 1, { current: true }), version('b', at(2026, 9, 18, 14, 0), 1), version('a', at(2026, 9, 18, 9, 0), 1)];
    expect(closestVersion(list, at(2026, 9, 18, 14, 40))?.id).toBe('b');
    expect(closestVersion(list, at(2026, 9, 18, 10, 0))?.id).toBe('a');
    expect(closestVersion([], at(2026, 9, 18, 10, 0))).toBeNull();
  });
});

describe('dayHeading and groupByDay', () => {
  it('names today and yesterday, then the date, with the year only for other years', () => {
    expect(dayHeading(at(2026, 9, 18, 9), NOW)).toBe('Today');
    expect(dayHeading(at(2026, 9, 17, 23), NOW)).toBe('Yesterday');
    expect(dayHeading(at(2026, 9, 3, 11), NOW)).toBe('3 Oct');
    expect(dayHeading(at(2025, 9, 3, 11), NOW)).toBe('3 Oct 2025');
    expect(dayHeading('not a time', NOW)).toBe('');
  });

  it('puts neighbouring versions of one calendar day under one heading, newest first', () => {
    const list = [version('a', at(2026, 9, 18, 14), 1), version('b', at(2026, 9, 18, 9), 1), version('c', at(2026, 9, 17, 17), 1), version('d', at(2026, 9, 3, 11), 1)];
    expect(groupByDay(list, NOW).map((group) => [group.heading, group.versions.map((v) => v.id)])).toEqual([
      ['Today', ['a', 'b']],
      ['Yesterday', ['c']],
      ['3 Oct', ['d']],
    ]);
    expect(groupByDay([], NOW)).toEqual([]);
  });
});

describe('withCurrentRow', () => {
  const draft = version('d', at(2026, 9, 18, 10, 42), 20, { kind: 'named', label: 'First draft' });

  it('a Current row older than the snapshot taken after it takes its time and says it is the same', () => {
    const current = version('current', at(2026, 9, 18, 10, 41), 20, { current: true });
    const out = withCurrentRow([current, draft]);
    expect(out.note).toBe('Same as “First draft”');
    expect(out.versions[0]?.created).toBe(draft.created);
  });

  it('a Current row saved after the snapshot says how the text changed since it', () => {
    const current = version('current', at(2026, 9, 18, 10, 50), 45, { current: true });
    const out = withCurrentRow([current, draft]);
    expect(out.note).toBe('+25 chars since “First draft”');
    expect(out.versions[0]?.created).toBe(current.created);
    expect(withCurrentRow([{ ...current, textLen: 20 }, draft]).note).toBe('Edited since “First draft”');
  });
});
