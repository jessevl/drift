/**
 * @file sectionOps.ts
 * @description The edits of a list's sections as pure functions on the array: add (at the end), rename or recolor, delete, and move one to another's place. Each returns the new array with `order` renumbered from 0.
 * Based on planneer@a73f6b2:frontend/src/components/pages/SectionManagerModal.tsx
 *
 * Used by: the section manager.
 */
import type { Section } from '../types';

function renumbered(sections: readonly Section[]): Section[] {
  return sections.map((section, order) => ({ ...section, order }));
}

/** A new section id, client-generated. */
export function newSectionId(): string {
  return `section-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function addSection(sections: readonly Section[], name: string, color: string | undefined, id: string = newSectionId()): Section[] {
  return renumbered([...sections, { id, name, order: sections.length, ...(color ? { color } : {}) }]);
}

export function editSection(sections: readonly Section[], id: string, name: string, color: string | undefined): Section[] {
  return renumbered(sections.map((s) => (s.id === id ? { id: s.id, name, order: s.order, ...(color ? { color } : {}) } : s)));
}

export function deleteSection(sections: readonly Section[], id: string): Section[] {
  return renumbered(sections.filter((s) => s.id !== id));
}

/** Moves `id` to the place of `targetId` (before it when moving up, after it when moving down). */
export function moveSection(sections: readonly Section[], id: string, targetId: string): Section[] {
  const from = sections.findIndex((s) => s.id === id);
  const to = sections.findIndex((s) => s.id === targetId);
  if (from === -1 || to === -1 || from === to) return renumbered(sections);
  const next = [...sections];
  const [moved] = next.splice(from, 1);
  if (moved) next.splice(to, 0, moved);
  return renumbered(next);
}
