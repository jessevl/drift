/**
 * @file commentText.ts
 * @description The plain text of a Word comment: its body is the document model's paragraphs (runs of text and other content), so the text is gathered from every `text` in them, a line per paragraph.
 * Used by: DocxSidePanel.
 */
import type { DocxEditorRef } from '@betteroffice/docx-react';

export type CommentLike = ReturnType<DocxEditorRef['getComments']>[number];

/** Every `text` string inside a value of the document model, in order. */
function texts(value: unknown, out: string[]): void {
  if (Array.isArray(value)) {
    for (const part of value) texts(part, out);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  for (const [key, part] of Object.entries(value)) {
    if (key === 'text' && typeof part === 'string') out.push(part);
    else if (typeof part === 'object') texts(part, out);
  }
}

export function commentText(comment: Pick<CommentLike, 'content'>): string {
  return comment.content
    .map((paragraph) => {
      const out: string[] = [];
      texts(paragraph, out);
      return out.join('');
    })
    .join('\n')
    .trim();
}
