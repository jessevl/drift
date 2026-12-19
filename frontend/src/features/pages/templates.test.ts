/**
 * @file templates.test.ts
 * @description Tests that every template makes a document the editor accepts: ordered blocks with elements.
 */
import { describe, expect, it } from 'vitest';
import { parseContent } from '@/editor/setup/content';
import { JOURNAL_LINES, PAGE_TEMPLATES, documentOf } from './templates';

describe('page templates', () => {
  it('makes documents the editor reads, in order', () => {
    for (const template of [...PAGE_TEMPLATES.map((t) => t.lines), JOURNAL_LINES]) {
      const doc = parseContent(JSON.stringify(documentOf(template)));
      const orders = Object.values(doc).map((block) => block.meta.order).sort((a, b) => a - b);
      expect(orders).toEqual(orders.map((_, i) => i));
    }
  });

  it('never opens with a heading that repeats the name: the page shows its name as the title', () => {
    for (const template of [...PAGE_TEMPLATES.map((t) => t.lines), JOURNAL_LINES]) expect(template[0]?.kind).not.toBe('HeadingOne');
  });

  it('gives a blank page one empty paragraph', () => {
    const blocks = Object.values(documentOf([])) as Array<{ type: string }>;
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.type).toBe('Paragraph');
  });

  it('keeps the blank template first, with unique ids', () => {
    expect(PAGE_TEMPLATES[0]?.id).toBe('blank');
    expect(new Set(PAGE_TEMPLATES.map((t) => t.id)).size).toBe(PAGE_TEMPLATES.length);
  });
});
