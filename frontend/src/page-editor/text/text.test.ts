/**
 * @file text.test.ts
 * @description The text tools of the page on a headless editor: which typed or pasted text is one address (linkUrlOf),
 * making, changing and removing a link (wrapLink, setLinkUrl, unwrapLink) and an item link with the caret after it
 * (insertItemLink), the inline Markdown marks when a word ends (withText, applyInlineMark), the typed-trigger host, and Cmd/Ctrl+A
 * in two steps (the caret's line, then every block: ui/blockKeys).
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { Editor, Node, Transforms } from 'slate';
import { blockMapToSlate, slateToBlockMap } from '../adapter';
import { createBlockEditor } from '../createBlockEditor';
import { activeLink, insertItemLink, linkUrlOf, setLinkUrl, unwrapLink, wrapLink } from './links';
import { blockSelectionOf } from '../ui/blockSelection';
import { blockKey } from '../ui/blockKeys';
import { setTextHost } from './withText';

function editorOf(texts: string[], type = 'Paragraph', element = 'paragraph') {
  const doc: Record<string, unknown> = {};
  texts.forEach((text, order) => {
    const id = `b${order}`;
    doc[id] = { id, type, meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: element, props: { nodeType: 'block' }, children: [{ text }] }] };
  });
  const editor = createBlockEditor();
  editor.children = blockMapToSlate(doc).nodes;
  return editor;
}

/** The first block's content children as stored. */
function stored(editor: Editor): unknown[] {
  const map = slateToBlockMap(editor.children) as Record<string, { meta: { order: number }; value: Array<{ children: unknown[] }> }>;
  const first = Object.values(map).sort((a, b) => a.meta.order - b.meta.order)[0];
  return first?.value[0]?.children ?? [];
}

const at = (block: number, offset: number) => ({ path: [block, 0, 0], offset });

function type(editor: Editor, text: string) {
  for (const char of text) editor.insertText(char);
}

describe('linkUrlOf', () => {
  it('takes one address and nothing else', () => {
    expect(linkUrlOf('https://example.org/a?b=1', '')).toBe('https://example.org/a?b=1');
    expect(linkUrlOf('  mailto:me@example.org ', '')).toBe('mailto:me@example.org');
    expect(linkUrlOf('www.example.org', '')).toBe('https://www.example.org');
    expect(linkUrlOf('http://localhost:3000/x', '')).toBe('http://localhost:3000/x');
    expect(linkUrlOf('see https://example.org', '')).toBeNull();
    expect(linkUrlOf('example', '')).toBeNull();
    expect(linkUrlOf('', '')).toBeNull();
  });

  it('keeps a link to an item of this workspace as /i/<id>, also from the app’s full address', () => {
    expect(linkUrlOf('/i/abcdefghijklmno', '')).toBe('/i/abcdefghijklmno');
    expect(linkUrlOf('https://drift.example/i/abcdefghijklmno', 'https://drift.example')).toBe('/i/abcdefghijklmno');
  });
});

describe('links', () => {
  it('wraps selected text, stored as Drift’s editor stores a link, with the caret after it', () => {
    const editor = editorOf(['read the docs now']);
    Transforms.select(editor, { anchor: at(0, 9), focus: at(0, 13) });
    expect(wrapLink(editor, 'https://example.org/docs')).toBe(true);
    expect(stored(editor)).toEqual([
      { text: 'read the ' },
      { id: expect.any(String), type: 'link', props: { url: 'https://example.org/docs', target: '_self', rel: 'noopener noreferrer', title: 'docs', nodeType: 'inline' }, children: [{ text: 'docs' }] },
      { text: ' now' },
    ]);
    expect(editor.selection?.anchor).toEqual(editor.selection?.focus);
    expect(activeLink(editor)).toBeNull();
    // A key typed at once (held while the link field gives the page the focus back) is not part of the link.
    type(editor, '!');
    expect(stored(editor)[1]).toMatchObject({ type: 'link', children: [{ text: 'docs' }] });
    expect(stored(editor)[2]).toEqual({ text: '! now' });
  });

  it('at a caret puts the address in as its own text; inside a link it changes that link', () => {
    const editor = editorOf(['go ']);
    Transforms.select(editor, at(0, 3));
    wrapLink(editor, 'https://a.example/');
    expect(Node.string(editor.children[0] as Node)).toBe('go https://a.example/');
    type(editor, 'x');
    expect(Node.string(editor.children[0] as Node)).toBe('go https://a.example/x');
    expect(activeLink(editor)).toBeNull();

    Transforms.select(editor, { path: [0, 0, 1, 0], offset: 2 });
    const link = activeLink(editor);
    expect(link).not.toBeNull();
    wrapLink(editor, 'https://b.example/');
    expect(JSON.stringify(stored(editor))).toContain('"url":"https://b.example/"');
    if (link) setLinkUrl(editor, link[1], 'https://c.example/');
    expect(JSON.stringify(stored(editor))).toContain('"url":"https://c.example/"');
    if (link) unwrapLink(editor, link[1]);
    expect(JSON.stringify(stored(editor))).not.toContain('"type":"link"');
    expect(Node.string(editor.children[0] as Node)).toBe('go https://a.example/x');
  });

  it('puts an item link with no title, and the next keys land after it', () => {
    const editor = editorOf(['See ']);
    Transforms.select(editor, at(0, 4));
    insertItemLink(editor, 'abcdefghijklmno', 'Quotes', at(0, 4));
    type(editor, 'XY');
    const children = stored(editor) as Array<{ type?: string; props?: Record<string, unknown>; text?: string }>;
    expect(children.find((child) => child.type === 'link')?.props).toMatchObject({ url: '/i/abcdefghijklmno', title: '' });
    expect(children.at(-1)?.text).toBe('XY');
  });
});

describe('inline Markdown marks', () => {
  it('marks the word when it ends and keeps the next letters plain', () => {
    const editor = editorOf(['']);
    Transforms.select(editor, at(0, 0));
    type(editor, 'a **bold** b *it*, ~~gone~~ `x()`.');
    expect(stored(editor)).toEqual([
      { text: 'a ' },
      { text: 'bold', bold: true },
      { text: ' b ' },
      { text: 'it', italic: true },
      { text: ', ' },
      { text: 'gone', strike: true },
      { text: ' ' },
      { text: 'x()', code: true },
      { text: '.' },
    ]);
  });

  it('leaves code blocks and code text alone', () => {
    const editor = editorOf([''], 'Code', 'code');
    Transforms.select(editor, at(0, 0));
    type(editor, '**a** ');
    expect(Node.string(editor.children[0] as Node)).toBe('**a** ');
  });
});

describe('the typed-trigger host', () => {
  it('is told each typed text, and may take it', () => {
    const editor = editorOf(['']);
    Transforms.select(editor, at(0, 0));
    const afterText = vi.fn();
    setTextHost(editor, { beforeText: (text) => text === '@', afterText });
    type(editor, 'a@b');
    expect(Node.string(editor.children[0] as Node)).toBe('ab');
    expect(afterText.mock.calls.map(([text]) => text)).toEqual(['a', 'b']);
    setTextHost(editor, null);
    type(editor, '@');
    expect(Node.string(editor.children[0] as Node)).toBe('ab@');
  });
});

describe('Cmd/Ctrl+A', () => {
  const selectAll = (editor: Editor) => blockKey(editor, new KeyboardEvent('keydown', { key: 'a', ctrlKey: true }), () => {});

  it('selects the caret’s line first and every block on the second press', () => {
    const editor = editorOf(['First', 'Middle line', '']);
    Transforms.select(editor, at(1, 3));
    expect(selectAll(editor)).toBe(true);
    expect(editor.selection && Editor.string(editor, editor.selection)).toBe('Middle line');
    expect(blockSelectionOf(editor).run()).toBeNull();
    expect(selectAll(editor)).toBe(true);
    expect(blockSelectionOf(editor).run()).toEqual({ from: 0, to: 2 });
  });

  it('selects every block at once from an empty line', () => {
    const editor = editorOf(['First', '']);
    Transforms.select(editor, at(1, 0));
    expect(selectAll(editor)).toBe(true);
    expect(blockSelectionOf(editor).run()).toEqual({ from: 0, to: 1 });
  });
});
