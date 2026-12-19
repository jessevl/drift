import { describe, expect, it } from 'vitest';
import { tileColumns, tilesToShow } from './tileLayout';

describe('tileColumns', () => {
  it('keeps tiles at their minimum width', () => {
    expect(tileColumns(0)).toBe(1);
    expect(tileColumns(300)).toBe(1);
    expect(tileColumns(364)).toBe(2);
    expect(tileColumns(520)).toBe(2);
    expect(tileColumns(900)).toBe(5);
  });
});

describe('tilesToShow', () => {
  it('shows whole rows, at most two', () => {
    expect(tilesToShow(3, 4)).toBe(3);
    expect(tilesToShow(10, 4)).toBe(8);
    expect(tilesToShow(7, 4)).toBe(4);
    expect(tilesToShow(10, 2)).toBe(4);
    expect(tilesToShow(10, 6)).toBe(6);
  });
});
