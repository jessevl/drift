/**
 * @file clipboard.test.ts
 * @description The clipboard of the page on a headless editor: HTML from other apps read with Drift's element mapping
 * (htmlToBlocks), Drift's block clipboard written and read back with fresh ids (driftClipboard), and pastes and copies through the
 * editor: where blocks go, the caret after them, one undo step, a part of a line pasting inline, Markdown and
 * plain text, a web address over a selection, and text in a code block.
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { Editor, Node, Transforms } from 'slate';
import { HistoryEditor } from 'slate-history';
import { blockMapToSlate, slateToBlockMap } from '../../adapter';
import { createBlockEditor } from '../../createBlockEditor';
import { isBlockElement } from '../../types';
import { blockSelectionOf } from '../../ui/blockSelection';
import { SLATE_FRAGMENT, encodeFragment, writeSelection } from './copy';
import { readBlocks, writeBlocks } from './driftClipboard';
import { htmlToBlocks, textBlock, type StoredBlockData } from './htmlToBlocks';

type Line = [type: string, text: string];
const ELEMENT: Record<string, string> = { Paragraph: 'paragraph', HeadingTwo: 'heading-two', BulletedList: 'bulleted-list', Code: 'code' };

function editorOf(lines: Line[]) {
  const doc: Record<string, unknown> = {};
  lines.forEach(([type, text], order) => {
    const id = `b${order}`;
    doc[id] = { id, type, meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: ELEMENT[type], props: { nodeType: 'block' }, children: [{ text }] }] };
  });
  const editor = createBlockEditor();
  editor.children = blockMapToSlate(doc).nodes;
  return editor;
}

/** A clipboard as the browser hands it over. */
function clip(data: Record<string, string>): DataTransfer {
  const store = new Map(Object.entries(data));
  // A test double: only what the paste and the copy read and write.
  return { files: [] as unknown as FileList, getData: (type: string) => store.get(type) ?? '', setData: (type: string, value: string) => void store.set(type, value), types: [...store.keys()] } as unknown as DataTransfer;
}

const summary = (editor: Editor) => editor.children.filter(isBlockElement).map((b) => [b.blockType, Node.string(b)]);
const kinds = (blocks: StoredBlockData[]) => blocks.map((b) => [b.type, (b.value[0] as { children?: unknown[] }).children?.map((c) => (c as { text?: string }).text ?? 'link').join('') ?? '', b.meta.depth]);

describe('htmlToBlocks', () => {
  it('maps elements to block types as Drift does, with depth, marks and links', () => {
    const blocks = htmlToBlocks(
      '<h2>Head</h2><p>Some <b>bold</b> and <a href="https://x.org">a link</a></p><ul><li>One<ul><li>Two</li></ul></li></ul><ol><li>Num</li></ol>' +
        '<ul><li>[x] Done</li><li><input type="checkbox"> Open</li></ul><blockquote><p>Q1</p><p>Q2</p></blockquote><dl data-theme="info">Note</dl><hr><pre class="language-ts">const a = 1;\n  b;\n</pre>',
    );
    expect(kinds(blocks)).toEqual([
      ['HeadingTwo', 'Head', 0],
      ['Paragraph', 'Some bold and link', 0],
      ['BulletedList', 'One', 0],
      ['BulletedList', 'Two', 1],
      ['NumberedList', 'Num', 0],
      ['TodoList', 'Done', 0],
      ['TodoList', 'Open', 0],
      ['Blockquote', 'Q1\nQ2', 0],
      ['Callout', 'Note', 0],
      ['Divider', '', 0],
      ['Code', 'const a = 1;\n  b;', 0],
    ]);
    const para = blocks[1]?.value[0] as { children: Array<Record<string, unknown>> };
    expect(para.children).toContainEqual({ text: 'bold', bold: true });
    expect(para.children.find((c) => c.type === 'link')).toMatchObject({ props: { url: 'https://x.org', target: '_self', rel: 'noopener noreferrer', nodeType: 'inline' }, children: [{ text: 'a link' }] });
    expect((blocks[5]?.value[0] as { props: { checked: boolean } }).props.checked).toBe(true);
    expect((blocks[6]?.value[0] as { props: { checked: boolean } }).props.checked).toBe(false);
    expect((blocks[8]?.value[0] as { props: { theme: string } }).props.theme).toBe('info');
    expect((blocks[10]?.value[0] as { props: { language: string } }).props.language).toBe('ts');
    expect(blocks.map((b) => b.meta.order)).toEqual(blocks.map((_b, i) => i));
  });

  it('keeps loose text as a paragraph, lifts a web picture out of its paragraph and reads a table', () => {
    const blocks = htmlToBlocks('Loose <i>text</i><br>line two<p>Before <a href="https://e.org/"><img src="https://e.org/p.png" alt="pic"></a> after</p><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>');
    expect(blocks.map((b) => b.type)).toEqual(['Paragraph', 'Paragraph', 'Image', 'Paragraph', 'AdvancedTable']);
    expect(Node.string(blockMapToSlate({ a: blocks[0] }).nodes[0] as Node)).toBe('Loose text\nline two');
    expect((blocks[2]?.value[0] as { props: { src: string; alt: string; nodeType: string } }).props).toMatchObject({ src: 'https://e.org/p.png', alt: 'pic', nodeType: 'void' });
    expect(JSON.stringify(blocks[4]?.value)).toContain('"text":"2"');
  });

  it('reads nothing from HTML without text', () => {
    expect(htmlToBlocks('<meta charset="utf-8"><p> </p>').map((b) => b.type)).toEqual(['Paragraph']);
    expect(htmlToBlocks('<span>  </span>')).toEqual([]);
  });
});

describe("Drift's block clipboard", () => {
  it('writes Yoopta-shaped HTML with the blocks as JSON, and reads them back with fresh ids', () => {
    const blocks = [textBlock('HeadingTwo', [{ text: 'Head' }], { order: 0, depth: 0 }), textBlock('TodoList', [{ text: 'Task', bold: true }], { order: 1, depth: 1 }, { checked: true })];
    const { html, text } = writeBlocks(blocks);
    expect(html).toMatch(/^<body id="yoopta-clipboard" data-editor-id="[^"]+" data-yoopta-json="/);
    expect(html).toContain('<h2 data-meta-align="left" data-meta-depth="0"');
    expect(html).toContain('<li>[x] <strong style="font-weight: bolder;">Task</strong></li>');
    expect(text).toBe('Head\n\n[x] Task');
    const back = readBlocks(html);
    expect(back?.map((b) => [b.type, b.meta.depth, b.meta.order])).toEqual([['HeadingTwo', 0, 0], ['TodoList', 1, 1]]);
    expect(back?.[1]?.value[0]).toMatchObject({ type: 'todo-list', props: { checked: true }, children: [{ text: 'Task', bold: true }] });
    expect(back?.[0]?.id).not.toBe(blocks[0]?.id);
    expect((back?.[0]?.value[0] as { id: string }).id).not.toBe((blocks[0]?.value[0] as { id: string }).id);
  });

  it('is not read from other HTML', () => {
    expect(readBlocks('<p>hello</p>')).toBeNull();
  });
});

describe('paste and copy through the editor', () => {
  it('pastes several blocks in place of an empty line, the caret after them, and one undo takes them back', () => {
    const editor = editorOf([['Paragraph', 'Top'], ['Paragraph', '']]);
    Transforms.select(editor, Editor.end(editor, [1]));
    editor.insertData(clip({ 'text/html': '<h2>Web head</h2><p>Web body</p>', 'text/plain': 'Web head\nWeb body' }));
    expect(summary(editor)).toEqual([['Paragraph', 'Top'], ['HeadingTwo', 'Web head'], ['Paragraph', 'Web body']]);
    editor.insertText('k');
    expect(summary(editor)[2]).toEqual(['Paragraph', 'Web bodyk']);
    if (!HistoryEditor.isHistoryEditor(editor)) throw new Error('the page editor keeps a history');
    editor.undo();
    editor.undo();
    expect(summary(editor)).toEqual([['Paragraph', 'Top'], ['Paragraph', '']]);
  });

  it('puts blocks after a line with text, and one paragraph inline at the caret', () => {
    const editor = editorOf([['Paragraph', 'Hello world']]);
    Transforms.select(editor, { path: [0, 0, 0], offset: 5 });
    editor.insertData(clip({ 'text/plain': ' brave' }));
    expect(summary(editor)).toEqual([['Paragraph', 'Hello brave world']]);
    editor.insertData(clip({ 'text/plain': 'First\nstill first\n\nSecond' }));
    expect(summary(editor)).toEqual([['Paragraph', 'Hello brave world'], ['Paragraph', 'First\nstill first'], ['Paragraph', 'Second']]);
  });

  it('reads Markdown as blocks', () => {
    const editor = editorOf([['Paragraph', '']]);
    Transforms.select(editor, Editor.end(editor, [0]));
    editor.insertData(clip({ 'text/plain': '## MD head\n\nMD **bold**\n\n- item' }));
    expect(summary(editor)).toEqual([['HeadingTwo', 'MD head'], ['Paragraph', 'MD bold'], ['BulletedList', 'item']]);
  });

  it("copies blocks across a selection as Drift's clipboard, and the copy pastes back as new blocks", () => {
    const editor = editorOf([['Paragraph', 'a b5'], ['HeadingTwo', 'Section 2'], ['Paragraph', 'rest']]);
    Transforms.select(editor, { anchor: { path: [0, 0, 0], offset: 2 }, focus: Editor.end(editor, [1]) });
    const data = clip({});
    expect(writeSelection(editor, data)).toBe(true);
    expect(data.getData('text/plain')).toBe('b5\n\nSection 2');
    Transforms.select(editor, Editor.end(editor, [2]));
    editor.insertData(data);
    expect(summary(editor)).toEqual([['Paragraph', 'a b5'], ['HeadingTwo', 'Section 2'], ['Paragraph', 'rest'], ['Paragraph', 'b5'], ['HeadingTwo', 'Section 2']]);
    const ids = editor.children.filter(isBlockElement).map((b) => b.blockId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('copies selected blocks whole, ids and all, as the block selection pastes them back', () => {
    const editor = editorOf([['Paragraph', 'one'], ['HeadingTwo', 'two'], ['Paragraph', 'three']]);
    const ids = editor.children.filter(isBlockElement).map((b) => b.blockId);
    blockSelectionOf(editor).selectRun({ from: 1, to: 1 });
    const data = clip({});
    expect(writeSelection(editor, data)).toBe(true);
    const fragment = JSON.parse(decodeURIComponent(window.atob(data.getData(SLATE_FRAGMENT)))) as unknown[];
    expect(fragment).toEqual([expect.objectContaining({ type: 'block', blockType: 'HeadingTwo', blockId: ids[1] })]);
    expect(data.getData('text/plain')).toBe('two');
    expect(data.getData('text/html')).not.toBe('');
  });

  it('copies a part of one line as the block element fragment, which pastes inline (as a block of Drift\'s editor writes it)', () => {
    const editor = editorOf([['Paragraph', 'one two three']]);
    Transforms.select(editor, { anchor: { path: [0, 0, 0], offset: 4 }, focus: { path: [0, 0, 0], offset: 7 } });
    const data = clip({});
    writeSelection(editor, data);
    const fragment = JSON.parse(decodeURIComponent(window.atob(data.getData(SLATE_FRAGMENT)))) as Array<{ type: string; children: Array<{ text: string }> }>;
    expect(fragment).toEqual([expect.objectContaining({ type: 'paragraph', children: [{ text: 'two' }] })]);
    Transforms.select(editor, Editor.end(editor, [0]));
    editor.insertData(clip({ [SLATE_FRAGMENT]: encodeFragment([{ id: 'x', type: 'heading-two', props: { nodeType: 'block' }, children: [{ text: ' four', italic: true }] }]) }));
    expect(summary(editor)).toEqual([['Paragraph', 'one two three four']]);
  });

  it('links selected text when a web address is pasted over it', () => {
    const editor = editorOf([['Paragraph', 'see the docs']]);
    Transforms.select(editor, { anchor: { path: [0, 0, 0], offset: 8 }, focus: { path: [0, 0, 0], offset: 12 } });
    editor.insertData(clip({ 'text/plain': 'https://example.org/docs' }));
    const stored = Object.values(slateToBlockMap(editor.children))[0] as { value: Array<{ children: Array<Record<string, unknown>> }> };
    expect(stored.value[0]?.children.find((c) => c.type === 'link')).toMatchObject({ props: { url: 'https://example.org/docs', title: 'docs' }, children: [{ text: 'docs' }] });
    expect(summary(editor)).toEqual([['Paragraph', 'see the docs']]);
  });

  it('pastes text into a code block as it is', () => {
    const editor = editorOf([['Code', 'x']]);
    Transforms.select(editor, Editor.end(editor, [0]));
    editor.insertData(clip({ 'text/plain': '\n# not a heading\n- nor a list', 'text/html': '<h1>ignored</h1>' }));
    expect(summary(editor)).toEqual([['Code', 'x\n# not a heading\n- nor a list']]);
  });
});
