/**
 * @file inlineMarkdown.ts
 * @description The inline Markdown shortcuts of a page: what `**bold**`, `*italic*`, `~~strike~~` and `` `code` `` become when the word ends.
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/utils/markdownShortcutCommands.ts
 * Used by: page-editor/text/withText.
 */
type InlineMarkdownMark = 'bold' | 'italic' | 'strike' | 'code';

interface InlineMarkdownShortcut {
  pattern: RegExp;
  marks: InlineMarkdownMark[];
}

/** The inline Markdown marks applied when a word ends (`**bold**`, `*italic*`, `~~strike~~`, `` `code` ``), longest first. */
export const INLINE_MARKDOWN_SHORTCUTS: readonly InlineMarkdownShortcut[] = [
  { pattern: /(^|\s)(\*\*\*([^*\n]+)\*\*\*)$/, marks: ['bold', 'italic'] },
  { pattern: /(^|\s)(___([^_\n]+)___)$/, marks: ['bold', 'italic'] },
  { pattern: /(^|\s)(\*\*([^*\n]+)\*\*)$/, marks: ['bold'] },
  { pattern: /(^|\s)(__([^_\n]+)__)$/, marks: ['bold'] },
  { pattern: /(^|\s)(\*([^*\n]+)\*)$/, marks: ['italic'] },
  { pattern: /(^|\s)(_([^_\n]+)_)$/, marks: ['italic'] },
  { pattern: /(^|\s)(~~([^~\n]+)~~)$/, marks: ['strike'] },
  { pattern: /(^|\s)(~([^~\n]+)~)$/, marks: ['strike'] },
  { pattern: /(^|\s)(`([^`\n]+)`)$/, marks: ['code'] },
];
