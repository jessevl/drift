/**
 * @file titleFileName.test.ts
 * @description Tests the file name a typed page title becomes, and the suffix a taken title gets.
 */
import { describe, expect, it } from 'vitest';
import { freeTitle, titleToFileName } from './titleFileName';

describe('titleToFileName', () => {
  it('adds the page extension once and ignores an empty title', () => {
    expect(titleToFileName('Plan')).toBe('Plan.dpage');
    expect(titleToFileName('Plan.dpage')).toBe('Plan.dpage');
    expect(titleToFileName('  ')).toBeNull();
  });
});

describe('freeTitle', () => {
  it('keeps a free title as typed', () => {
    expect(freeTitle('Version test', ['Other.dpage'])).toBe('Version test');
  });
  it('suffixes a taken title, ignoring case and the page extension', () => {
    expect(freeTitle('Version test', ['version TEST.dpage'])).toBe('Version test (2)');
    expect(freeTitle('Version test', ['Version test.dpages', 'Version test (2).dpage'])).toBe('Version test (3)');
  });
});
