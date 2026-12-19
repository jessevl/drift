/**
 * @file commentText.test.ts
 * @description A Word comment's text, gathered from the document model's paragraphs.
 */
import { describe, expect, it } from 'vitest';
import { commentText } from './commentText';

describe('commentText', () => {
  it('joins the runs of a paragraph and puts paragraphs on lines', () => {
    const content = [
      { type: 'paragraph', content: [{ type: 'run', content: [{ type: 'text', text: 'Check the ' }] }, { type: 'run', content: [{ type: 'text', text: 'wall' }] }] },
      { type: 'paragraph', content: [{ type: 'run', content: [{ type: 'text', text: 'before May.' }] }] },
    ];
    expect(commentText({ content } as unknown as Parameters<typeof commentText>[0])).toBe('Check the wall\nbefore May.');
  });
});
