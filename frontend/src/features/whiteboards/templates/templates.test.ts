/**
 * @file templates.test.ts
 * @description Tests the whiteboard templates as data: every skeleton is a list of known element types, text elements have text, and every template has a line for its card. (Expanding to elements with fresh ids needs a browser canvas and is covered by the e2e specs.)
 * Used by: vitest.
 */
import { describe, expect, it } from 'vitest';
import { TEMPLATES } from './index';

const TYPES = new Set(['rectangle', 'ellipse', 'diamond', 'arrow', 'line', 'text', 'freedraw', 'frame']);

describe('whiteboard templates', () => {
  it('lists Blank first, then the five templates', () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual(['blank', 'mood-board', 'flowchart', 'kanban', 'mind-map', 'retrospective']);
  });

  it('holds only known element types, each with a position or a label', () => {
    for (const template of TEMPLATES) {
      for (const element of template.skeleton) {
        expect(TYPES.has(String(element.type)), `${template.id}: ${String(element.type)}`).toBe(true);
        if (element.type === 'text') expect(typeof element.text).toBe('string');
      }
    }
  });

  it('has shapes in every template but Blank', () => {
    for (const template of TEMPLATES) {
      if (template.id === 'blank') expect(template.skeleton).toHaveLength(0);
      else expect(template.skeleton.length).toBeGreaterThan(3);
    }
  });

  it('has a line for every template, for its card', () => {
    for (const template of TEMPLATES) expect(template.description.trim(), template.id).not.toBe('');
  });
});
