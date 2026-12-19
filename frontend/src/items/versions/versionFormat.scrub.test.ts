/**
 * @file versionFormat.scrub.test.ts
 * @description Tests which snapshots the page scrubber stops at: every snapshot, oldest first, never the current row.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { PageVersion } from '@/api/pageVersionsApi';
import { stopsOf } from './versionFormat';

const v = (id: string, current = false): PageVersion => ({ id, created: '', createdBy: '', createdByName: '', editors: [], kind: 'auto', label: '', size: 0, blocks: 0, textLen: 0, current });

describe('stopsOf', () => {
  it('orders the snapshots oldest first and leaves the current version out', () => {
    expect(stopsOf([v('current', true), v('c'), v('b'), v('a')]).map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });
});
