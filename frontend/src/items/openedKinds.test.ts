/**
 * @file openedKinds.test.ts
 * @vitest-environment jsdom
 * @description Tests of the short memory of the items opened last, which lets a view draw its skeleton before the workspace has loaded.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { openedKindOf, rememberOpened } from './openedKinds';

describe('openedKinds', () => {
  beforeEach(() => localStorage.clear());

  it('remembers the type and name of an opened item', () => {
    rememberOpened({ id: 'a', type: 'page', name: 'Plan' });
    expect(openedKindOf('a')).toEqual({ id: 'a', type: 'page', name: 'Plan' });
    expect(openedKindOf('b')).toBeUndefined();
  });

  it('keeps the latest name and only the last dozen items', () => {
    for (let i = 0; i < 15; i++) rememberOpened({ id: `p${i}`, type: 'page', name: `Page ${i}` });
    expect(openedKindOf('p0')).toBeUndefined();
    expect(openedKindOf('p14')?.name).toBe('Page 14');
    rememberOpened({ id: 'p14', type: 'page', name: 'Renamed' });
    expect(openedKindOf('p14')?.name).toBe('Renamed');
  });

  it('ignores damaged storage', () => {
    localStorage.setItem('drift-opened-kinds', '{not json');
    expect(openedKindOf('a')).toBeUndefined();
    localStorage.setItem('drift-opened-kinds', JSON.stringify([{ id: 1 }, 'x']));
    expect(openedKindOf('a')).toBeUndefined();
  });
});
