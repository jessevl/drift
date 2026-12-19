/**
 * @file pastedLines.test.ts
 * @description Tests reading pasted text as several tasks: bullets, checkboxes and numbers are dropped, empty lines skipped, one line stays text.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { pastedLines } from './pastedLines';

describe('pastedLines', () => {
  it('splits lines and drops list markers', () => {
    expect(pastedLines('- milk\n* eggs tomorrow\n[ ] bread\n1. butter\n\n  • jam ')).toEqual(['milk', 'eggs tomorrow', 'bread', 'butter', 'jam']);
  });
  it('leaves one line alone', () => {
    expect(pastedLines('just one line')).toBeNull();
    expect(pastedLines('one line\n\n')).toBeNull();
  });
});
