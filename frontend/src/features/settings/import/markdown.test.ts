/**
 * @file markdown.test.ts
 * @description Tests Markdown to page documents (blocks, inline marks, nesting, code fences) and the planning of a picked folder (folders, index pages, loose files, skipped files).
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { markdownToDoc, parseInline, planMarkdownImport, safeName, type ImportNode } from './markdown';

const blocksOf = (doc: ReturnType<typeof markdownToDoc>) => Object.values(doc).sort((a, b) => a.meta.order - b.meta.order);
const shape = (nodes: ImportNode[]): unknown[] =>
  nodes.map((n) => (n.kind === 'folder' ? { folder: n.name, children: shape(n.children) } : n.children.length > 0 ? { page: n.name, children: shape(n.children) } : { page: n.name }));

describe('parseInline', () => {
  it('reads bold, italic, code and strikethrough', () => {
    expect(parseInline('a **b** and *c* and `d` and ~~e~~')).toEqual([
      { text: 'a ' },
      { text: 'b', bold: true },
      { text: ' and ' },
      { text: 'c', italic: true },
      { text: ' and ' },
      { text: 'd', code: true },
      { text: ' and ' },
      { text: 'e', strike: true },
    ]);
  });

  it('keeps plain text whole, and shows a link as its label and address', () => {
    expect(parseInline('nothing special')).toEqual([{ text: 'nothing special' }]);
    expect(parseInline('see [the docs](https://example.com)')).toEqual([{ text: 'see the docs (https://example.com)' }]);
  });
});

describe('markdownToDoc', () => {
  it('converts headings, lists, quotes, dividers and to-dos in order', () => {
    const doc = markdownToDoc('# Title\n\n## Sub\n\n- one\n- [x] done\n- [ ] open\n1. first\n> quoted\n---\ntext');
    expect(blocksOf(doc).map((b) => [b.type, b.value[0]?.type])).toEqual([
      ['HeadingOne', 'heading-one'],
      ['HeadingTwo', 'heading-two'],
      ['BulletedList', 'bulleted-list'],
      ['TodoList', 'todo-list'],
      ['TodoList', 'todo-list'],
      ['NumberedList', 'numbered-list'],
      ['Blockquote', 'blockquote'],
      ['Divider', 'divider'],
      ['Paragraph', 'paragraph'],
    ]);
    const todos = blocksOf(doc).filter((b) => b.type === 'TodoList');
    expect(todos.map((b) => b.value[0]?.props.checked)).toEqual([true, false]);
  });

  it('numbers blocks, so the same text always gives the same document', () => {
    const a = markdownToDoc('one\n\ntwo');
    expect(markdownToDoc('one\n\ntwo')).toEqual(a);
    expect(Object.keys(a)).toEqual(['block-1', 'block-2']);
  });

  it('turns a code fence into one code block with its language, keeping its lines', () => {
    const doc = markdownToDoc('```ts\nconst a = 1;\n\n  const b = 2;\n```\nafter');
    const blocks = blocksOf(doc);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.type).toBe('Code');
    expect(blocks[0]?.value[0]?.children).toEqual([{ text: 'const a = 1;\n\n  const b = 2;' }]);
    expect(blocks[0]?.value[0]).toMatchObject({ type: 'code', props: { language: 'ts' } });
    expect(blocks[1]?.value[0]?.children).toEqual([{ text: 'after' }]);
  });

  it('keeps list depth from the indentation', () => {
    const doc = markdownToDoc('- top\n  - nested\n    - deeper');
    expect(blocksOf(doc).map((b) => b.meta.depth)).toEqual([0, 1, 2]);
  });

  it('drops a first heading that only repeats the page name', () => {
    expect(blocksOf(markdownToDoc('# My Note\n\nbody', 'My Note')).map((b) => b.type)).toEqual(['Paragraph']);
    expect(blocksOf(markdownToDoc('# Other\n\nbody', 'My Note')).map((b) => b.type)).toEqual(['HeadingOne', 'Paragraph']);
  });

  it('gives nothing for an empty file', () => {
    expect(markdownToDoc('  \n\n')).toEqual({});
  });

  it('reads Windows line endings', () => {
    expect(blocksOf(markdownToDoc('a\r\n\r\nb'))).toHaveLength(2);
  });
});

describe('planMarkdownImport', () => {
  const file = (path: string, text = 'x') => ({ path, text });

  it('keeps folders as folders and loose files as pages', () => {
    const plan = planMarkdownImport([file('Notes/b.md'), file('Notes/a.md'), file('Notes/Work/c.md'), file('loose.md')]);
    expect(shape(plan.nodes)).toEqual([{ page: 'loose' }, { folder: 'Notes', children: [{ page: 'a' }, { page: 'b' }, { folder: 'Work', children: [{ page: 'c' }] }] }]);
    expect(plan.pages).toBe(4);
    expect(plan.folders).toBe(2);
  });

  it('makes a folder with a README or index a page whose subpages are the rest', () => {
    const plan = planMarkdownImport([file('Project/README.md', '# Project\n\nAbout'), file('Project/plan.md'), file('Project/Notes/index.md', 'Notes home'), file('Project/Notes/one.md')]);
    expect(shape(plan.nodes)).toEqual([{ page: 'Project', children: [{ page: 'plan' }, { page: 'Notes', children: [{ page: 'one' }] }] }]);
    const project = plan.nodes[0];
    expect(project?.kind === 'page' && Object.values(project.doc).map((b) => b.type)).toEqual(['Paragraph']); // the repeated title is dropped
    expect(plan.pages).toBe(4);
    expect(plan.folders).toBe(0);
  });

  it('accepts a file named after its folder as the index', () => {
    const plan = planMarkdownImport([file('Trip/trip.md', 'Plans'), file('Trip/day1.md')]);
    expect(shape(plan.nodes)).toEqual([{ page: 'Trip', children: [{ page: 'day1' }] }]);
  });

  it('turns every folder below an index page into a page, with an empty one when it has no index', () => {
    const plan = planMarkdownImport([file('A/index.md'), file('A/B/c.md')]);
    expect(shape(plan.nodes)).toEqual([{ page: 'A', children: [{ page: 'B', children: [{ page: 'c' }] }] }]);
    const b = plan.nodes[0]?.children[0];
    expect(b?.kind === 'page' && b.doc).toEqual({});
  });

  it('skips folders without Markdown and lists the other files', () => {
    const plan = planMarkdownImport([file('Pics/a.png'), file('Pics/b.jpg'), file('Docs/a.md')]);
    expect(shape(plan.nodes)).toEqual([{ folder: 'Docs', children: [{ page: 'a' }] }]);
    expect(plan.skipped).toEqual(['Pics/a.png', 'Pics/b.jpg']);
  });

  it('sorts names the way people count', () => {
    const plan = planMarkdownImport([file('d/10.md'), file('d/2.md'), file('d/1.md')]);
    expect(shape(plan.nodes)).toEqual([{ folder: 'd', children: [{ page: '1' }, { page: '2' }, { page: '10' }] }]);
  });

  it('reads .markdown and .txt files too', () => {
    expect(planMarkdownImport([file('a.markdown'), file('b.TXT')]).pages).toBe(2);
  });
});

describe('safeName', () => {
  it('replaces slashes and never gives an empty name', () => {
    expect(safeName('a/b')).toBe('a-b');
    expect(safeName('  ')).toBe('Untitled');
    expect(safeName('..')).toBe('Untitled');
  });
});
