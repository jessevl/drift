/**
 * @file recordNav.test.ts
 * @description Record navigation: the position reads "4 of 10", the arrows stop at the ends, a record that left the list has no place, and typing in a control does not walk records.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { neighbourId, recordPosition, walksRecords } from './recordNav';

const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id }));

describe('recordPosition', () => {
  it('counts from one', () => {
    expect(recordPosition(rows, 'a')).toEqual({ place: 1, total: 4 });
    expect(recordPosition(rows, 'd')).toEqual({ place: 4, total: 4 });
  });

  it('has no place for a record that is not in the list', () => {
    expect(recordPosition(rows, 'x')).toBeNull();
    expect(recordPosition([], 'a')).toBeNull();
  });
});

describe('neighbourId', () => {
  it('steps to the next and the previous record', () => {
    expect(neighbourId(rows, 'b', 1)).toBe('c');
    expect(neighbourId(rows, 'b', -1)).toBe('a');
  });

  it('stays on the first and last record instead of wrapping', () => {
    expect(neighbourId(rows, 'a', -1)).toBe('a');
    expect(neighbourId(rows, 'd', 1)).toBe('d');
  });

  it('gives nothing for a record that is gone', () => {
    expect(neighbourId(rows, 'x', 1)).toBeNull();
  });
});

describe('walksRecords', () => {
  it('maps the vertical arrows from plain ground', () => {
    const div = document.createElement('div');
    expect(walksRecords('ArrowDown', div)).toBe(1);
    expect(walksRecords('ArrowUp', div)).toBe(-1);
    expect(walksRecords('ArrowLeft', div)).toBe(0);
  });

  it('leaves the arrows to inputs and menus', () => {
    const input = document.createElement('input');
    document.body.append(input);
    expect(walksRecords('ArrowDown', input)).toBe(0);
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    const item = document.createElement('button');
    menu.append(item);
    document.body.append(menu);
    expect(walksRecords('ArrowUp', item)).toBe(0);
  });
});
