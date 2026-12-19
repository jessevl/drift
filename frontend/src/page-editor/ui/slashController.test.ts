/**
 * @file slashController.test.ts
 * @description The slash menu's state on a headless editor: a "/" opens it at the start of a line or after a space (also when typed
 * by the phone bar's add button), not inside a word; the query follows the text after the "/" and ranks the registry's entries;
 * it closes when the "/" goes or the caret leaves; Enter (the editor's insertBreak, as a phone keyboard sends it) inserts the
 * highlighted entry and removes the "/query"; the arrows wrap; a used entry comes first next time (a type's several entries kept
 * apart); an entry's own `run` is called with the block; the AI's "Write with AI…" comes last in its group and runs on the line.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor, Node, Transforms } from 'slate';
import { writeRecent } from '@/editor/plugins/editor-ui/recentBlocks';
import { BLOCK_TYPES } from '../blocks';
import { createBlockEditor } from '../createBlockEditor';
import { paragraphBlock } from '../commands';
import { isBlockElement } from '../types';
import { aiSlashEntries, openSlashBelow, slashOf } from './slashController';

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function page(...texts: string[]) {
  const editor = createBlockEditor();
  editor.children = texts.map((text) => paragraphBlock(text));
  Transforms.select(editor, Editor.end(editor, [texts.length - 1]));
  return editor;
}

async function type(editor: Editor, text: string) {
  for (const char of text) {
    editor.insertText(char);
    await settle();
  }
}

const types = (editor: Editor) => editor.children.map((node) => (isBlockElement(node) ? node.blockType : '?'));
const texts = (editor: Editor) => editor.children.map((node) => Node.string(node));

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('slash menu state', () => {
  it('"/h1" and Enter in one breath (the menu not yet told of the text, as a phone keyboard applies it) make a heading', () => {
    const editor = page('');
    Editor.withoutNormalizing(editor, () => editor.insertText('/'));
    editor.insertText('h1');
    editor.insertBreak();
    expect(types(editor)).toEqual(['HeadingOne']);
    expect(texts(editor)).toEqual(['']);
  });

  it('opens on a "/" at the start of a line, follows the query and inserts the highlighted entry on Enter', async () => {
    const editor = page('');
    const slash = slashOf(editor);
    await type(editor, '/');
    expect(slash.get()?.query).toBe('');
    expect(slash.get()?.items[0]?.title).toBe('Text');
    await type(editor, 'h2');
    expect(slash.get()?.items[0]?.title).toBe('Heading 2');
    editor.insertBreak();
    await settle();
    expect(slash.isOpen()).toBe(false);
    expect(types(editor)).toEqual(['HeadingTwo']);
    expect(texts(editor)).toEqual(['']);
  });

  it('opens after a space, not inside a word, and inserts under a line with text', async () => {
    const editor = page('and');
    const slash = slashOf(editor);
    await type(editor, '/');
    expect(slash.isOpen()).toBe(false);
    await type(editor, ' /bul');
    expect(slash.get()?.items[0]?.type).toBe('BulletedList');
    expect(slash.choose()).toBe(true);
    expect(texts(editor)).toEqual(['and/ ', '']);
    expect(types(editor)).toEqual(['Paragraph', 'BulletedList']);
    expect(editor.selection?.anchor.path[0]).toBe(1);
  });

  it('opens on a "/" and its query typed in one change (held keys typed at once when the page takes the focus)', async () => {
    const editor = page('');
    const slash = slashOf(editor);
    for (const char of '/toggle') editor.insertText(char);
    await settle();
    expect(slash.get()?.query).toBe('toggle');
    expect(slash.get()?.items[0]?.type).toBe('Toggle');
    const other = page('a/b');
    for (const char of 'cd') other.insertText(char);
    await settle();
    expect(slashOf(other).isOpen()).toBe(false);
  });

  it('closes when the "/" is deleted, the caret leaves or the line breaks', async () => {
    const editor = page('first', '');
    const slash = slashOf(editor);
    await type(editor, '/');
    editor.deleteBackward('character');
    await settle();
    expect(slash.isOpen()).toBe(false);
    await type(editor, '/');
    Transforms.select(editor, Editor.end(editor, [0]));
    await settle();
    expect(slash.isOpen()).toBe(false);
  });

  it('wraps the highlight with the arrows and closes on a query that matches nothing and goes on past a space', async () => {
    const editor = page('');
    const slash = slashOf(editor);
    await type(editor, '/');
    const count = slash.get()?.items.length ?? 0;
    slash.move(-1);
    expect(slash.get()?.selected).toBe(count - 1);
    slash.move(1);
    expect(slash.get()?.selected).toBe(0);
    await type(editor, 'zzq');
    expect(slash.get()?.items).toEqual([]);
    await type(editor, ' ');
    expect(slash.isOpen()).toBe(false);
    expect(texts(editor)).toEqual(['/zzq ']);
  });

  it('remembers the entry used and lists it first, under Recent', async () => {
    const editor = page('');
    const slash = slashOf(editor);
    await type(editor, '/todo');
    slash.choose();
    editor.insertBreak();
    editor.insertBreak();
    await settle();
    await type(editor, '/');
    expect(slash.get()?.items[0]).toMatchObject({ type: 'TodoList', group: 'Recent' });
  });

  it("keeps a type's several entries apart, in the list and in Recent", async () => {
    writeRecent(['ItemEmbed:Smart folder']);
    const editor = page('');
    const slash = slashOf(editor);
    await type(editor, '/');
    const items = slash.get()?.items ?? [];
    expect(items[0]).toMatchObject({ type: 'ItemEmbed', title: 'Smart folder', group: 'Recent' });
    const embeds = items.filter((item) => item.type === 'ItemEmbed');
    expect(embeds.map((item) => item.title)).toEqual(expect.arrayContaining(['Smart folder', 'Embed existing…', 'Database']));
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
    expect(embeds.find((item) => item.title === 'Embed existing…')?.key).toBe('ItemEmbed');
  });

  it("calls an entry's own run with the block, its /query removed", async () => {
    const editor = page('');
    const slash = slashOf(editor);
    const quote = BLOCK_TYPES.find((def) => def.type === 'Blockquote');
    if (!quote?.slash) throw new Error('no quote entry');
    const entry = [quote.slash].flat()[0];
    if (!entry) throw new Error('no quote entry');
    const run = vi.fn();
    entry.run = run;
    await type(editor, '/quote');
    try {
      slash.choose();
    } finally {
      delete entry.run;
    }
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ editor, path: [0] }));
    expect(texts(editor)).toEqual(['']);
    const [ctx] = run.mock.calls[0] as [{ insertDefault: () => void }];
    ctx.insertDefault();
    expect(types(editor)).toEqual(['Blockquote']);
  });

  it("opens from the phone bar's add button, on the empty line or on a new line under one with text", async () => {
    const empty = page('');
    openSlashBelow(empty);
    await settle();
    expect(slashOf(empty).isOpen()).toBe(true);
    expect(texts(empty)).toEqual(['/']);

    const full = page('text');
    openSlashBelow(full);
    await settle();
    expect(slashOf(full).isOpen()).toBe(true);
    expect(texts(full)).toEqual(['text', '/']);
  });

  it('"Write with AI…" comes last in its own group, recent use does not move it, and it runs on the line without its "/query"', async () => {
    const opened = vi.fn();
    const editor = page('above', '');
    const slash = slashOf(editor);
    slash.setExtra(aiSlashEntries({ options: [{ type: 'AiWrite', title: 'Write with AI…', icon: null, group: 'AI', aliases: ['ai', 'write'] }], actions: { AiWrite: opened } }));
    writeRecent(['AiWrite', 'HeadingTwo']);
    await type(editor, '/');
    const items = slash.get()?.items ?? [];
    expect(items[items.length - 1]).toMatchObject({ title: 'Write with AI…', group: 'AI', ai: true });
    expect(items.filter((item) => item.ai)).toHaveLength(1);
    await type(editor, 'wri');
    expect(slash.get()?.items[0]?.title).toBe('Write with AI…');
    expect(slash.choose()).toBe(true);
    await settle();
    expect(texts(editor)).toEqual(['above', '']);
    const line = editor.children[1];
    expect(opened).toHaveBeenCalledWith(isBlockElement(line) ? line.blockId : 'none');
    slash.setExtra([]);
  });
});
