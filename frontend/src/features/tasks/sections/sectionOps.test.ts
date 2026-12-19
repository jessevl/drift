/**
 * @file sectionOps.test.ts
 * @description Tests the section edits: add at the end, edit, delete, move, with the order renumbered.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { Section } from '../types';
import { addSection, deleteSection, editSection, moveSection } from './sectionOps';

const base: Section[] = [
  { id: 'a', name: 'Backlog', order: 0 },
  { id: 'b', name: 'Doing', order: 1, color: '#123456' },
  { id: 'c', name: 'Done', order: 2 },
];

describe('sectionOps', () => {
  it('adds a section at the end', () => {
    const next = addSection(base, 'Review', '#abcdef', 'd');
    expect(next.map((s) => s.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(next[3]).toEqual({ id: 'd', name: 'Review', order: 3, color: '#abcdef' });
  });

  it('renames and recolors one section', () => {
    const next = editSection(base, 'b', 'In progress', undefined);
    expect(next[1]).toEqual({ id: 'b', name: 'In progress', order: 1 });
    expect(next[0]).toEqual(base[0]);
  });

  it('deletes a section and renumbers', () => {
    expect(deleteSection(base, 'b').map((s) => [s.id, s.order])).toEqual([['a', 0], ['c', 1]]);
  });

  it('moves a section to the place of another, up or down', () => {
    expect(moveSection(base, 'c', 'a').map((s) => s.id)).toEqual(['c', 'a', 'b']);
    expect(moveSection(base, 'a', 'c').map((s) => s.id)).toEqual(['b', 'c', 'a']);
    expect(moveSection(base, 'a', 'a').map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(moveSection(base, 'x', 'a').map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });
});
