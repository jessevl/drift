/**
 * @file infoModel.test.ts
 * @description Tests which items show a Versions row in the Info panel and where the timeline's dots sit.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { hasVersions, peopleLine, timelineDots } from './infoModel';

describe('hasVersions', () => {
  it('is true for uploaded files and versioned native types only', () => {
    expect(hasVersions({ type: 'file' })).toBe(true);
    expect(hasVersions({ type: 'page' })).toBe(true);
    expect(hasVersions({ type: 'folder' })).toBe(false);
  });
});

describe('timelineDots', () => {
  it('spreads versions from the oldest to the newest by time', () => {
    expect(timelineDots([0, 25, 100])).toEqual([0, 25, 100]);
    expect(timelineDots([1000, 3000, 2000])).toEqual([0, 100, 50]);
  });

  it('puts a lone version, or versions at one moment, at the end', () => {
    expect(timelineDots([5])).toEqual([100]);
    expect(timelineDots([5, 5])).toEqual([100, 100]);
    expect(timelineDots([])).toEqual([]);
  });
});

describe('peopleLine', () => {
  it('names one, two and three people', () => {
    expect(peopleLine(['You'])).toBe('You');
    expect(peopleLine(['You', 'Mila'])).toBe('You and Mila');
    expect(peopleLine(['You', 'Mila', 'Jo'])).toBe('You, Mila and Jo');
    expect(peopleLine([])).toBe('');
  });
});
