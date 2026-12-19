/**
 * @file voidBlocks.test.ts
 * @description The void blocks on one headless editor, in their stored shapes: pictures from files go under the
 * caret's block (the first in place of an empty paragraph, centred, shown at a size that fits) and a file that cannot be taken is
 * reported while the others go in; an empty image block takes its upload; a block made from a picker replaces an empty line or goes
 * after a line with text; props and meta changes are one undo step; Save to drive and Make inline copy swap blocks in one step.
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor, Editor, Node, Transforms } from 'slate';
import { withHistory } from 'slate-history';

const storeImage = vi.fn();
const toastError = vi.fn();
vi.mock('@/editor/assets', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/editor/assets')>()), storeImage }));
vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/components')>()), toastError }));
const inlineReferenceOfFile = vi.fn();
vi.mock('@/items/assets/convert', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/items/assets/convert')>()), inlineReferenceOfFile }));

const { blockMapToSlate, slateToBlockMap } = await import('../adapter');
const { isBlockElement } = await import('../types');
const { withBlocks } = await import('../withBlocks');
const { insertImages, uploadIntoBlock } = await import('./image/imageUpload');
const { placeBlock } = await import('./place');
const { internalLinkBlock, taskLinkBlock } = await import('./links');
const { itemEmbedBlock, makeInlineCopy } = await import('./convert');
const { setBlockMeta, setVoidProps, voidProps } = await import('./voidBlock');
const { newBlock } = await import('../commands');

const SHA = `asset:${'a'.repeat(64)}`;
const stored = (name: string) => ({ src: SHA, alt: name, name: `${name}.png`, size: 10, width: 2000, height: 1000 });

function editorOf(lines: Array<[type: string, text: string]>) {
  const doc: Record<string, unknown> = {};
  lines.forEach(([type, text], order) => {
    const id = `b${order}`;
    doc[id] = { id, type, meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: type === 'Paragraph' ? 'paragraph' : 'heading-one', props: { nodeType: 'block' }, children: [{ text }] }] };
  });
  const editor = withBlocks(withHistory(createEditor()));
  editor.children = blockMapToSlate(doc).nodes;
  return editor;
}
const types = (editor: Editor) => editor.children.filter(isBlockElement).map((b) => b.blockType);
const idAt = (editor: Editor, index: number) => {
  const block = editor.children[index];
  if (!isBlockElement(block)) throw new Error(`no block at ${index}`);
  return block.blockId;
};

beforeEach(() => {
  storeImage.mockReset();
  toastError.mockReset();
});

describe('pictures from files', () => {
  it('the Image slash entry opens the file chooser in the same tap, after making the empty block', async () => {
    const { image } = await import('./image/image');
    const editor = editorOf([['Paragraph', '']]);
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const entry = [image.slash].flat()[0];
    const done = entry?.run?.({ editor, path: [0], insertDefault: () => Transforms.insertNodes(editor, newBlock('Image'), { at: [0] }) });
    // Synchronous: nothing is awaited before the chooser opens (Android Chrome needs the user's gesture).
    expect(done).toBeUndefined();
    expect(click).toHaveBeenCalledTimes(1);
    expect(types(editor)).toEqual(['Image', 'Paragraph']);
    click.mockRestore();
  });

  it('a pasted or dropped picture file is taken by the image block and goes under the given line', async () => {
    const { image } = await import('./image/image');
    expect(image.files?.accepts(new File(['1'], 'one.png', { type: 'image/png' }))).toBe(true);
    expect(image.files?.accepts(new File(['1'], 'notes.txt', { type: 'text/plain' }))).toBe(false);
    const editor = editorOf([['Paragraph', 'first'], ['Paragraph', 'second']]);
    Transforms.select(editor, Editor.start(editor, [1]));
    storeImage.mockResolvedValueOnce(stored('one'));
    await image.files?.insert({ editor, path: [0], files: [new File(['1'], 'one.png', { type: 'image/png' })] });
    expect(types(editor)).toEqual(['Paragraph', 'Image', 'Paragraph']);
  });

  it('go under the caret block, the first in place of an empty paragraph, as Drift stores a pasted picture', async () => {
    const editor = editorOf([['Paragraph', 'text'], ['Paragraph', '']]);
    Transforms.select(editor, Editor.start(editor, [1]));
    storeImage.mockResolvedValueOnce(stored('one')).mockRejectedValueOnce(new Error('Use a JPG, PNG, GIF or WebP image.')).mockResolvedValueOnce(stored('three'));
    await insertImages(editor, [new File(['1'], 'one.png'), new File(['2'], 'two.txt'), new File(['3'], 'three.png')]);
    expect(types(editor)).toEqual(['Paragraph', 'Image', 'Image']);
    expect(toastError).toHaveBeenCalledWith('Use a JPG, PNG, GIF or WebP image.');
    const map = slateToBlockMap(editor.children) as Record<string, { meta: Record<string, unknown>; value: Array<{ type: string; props: Record<string, unknown> }> }>;
    const picture = Object.values(map)[1];
    expect(picture?.meta).toEqual({ order: 1, depth: 0, align: 'center' });
    expect(picture?.value[0]?.type).toBe('image');
    expect(picture?.value[0]?.props).toEqual({ nodeType: 'void', src: SHA, alt: 'one', name: 'one.png', size: 10, width: 2000, height: 1000, sizes: { width: 896, height: 448 } });
  });

  it('fill an empty image block, keeping its fit', async () => {
    const editor = editorOf([['Paragraph', 'a']]);
    Transforms.insertNodes(editor, newBlock('Image'), { at: [1] });
    const id = idAt(editor, 1);
    expect(voidProps(editor.children[1] as never)).toMatchObject({ src: null, fit: 'contain', sizes: { width: 650, height: 500 } });
    storeImage.mockResolvedValueOnce(stored('pic'));
    await uploadIntoBlock(editor, id, new File(['x'], 'pic.png'), { fit: 'cover' });
    expect(voidProps(editor.children[1] as never)).toMatchObject({ src: SHA, fit: 'cover', sizes: { width: 896, height: 448 } });
  });
});

describe('block edits from a void view', () => {
  it('change props and meta in one undo step each', async () => {
    // Each change is its own press: the editor ends its batch of operations between them.
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const editor = editorOf([['Paragraph', 'a']]);
    Transforms.insertNodes(editor, itemEmbedBlock('item00000000001'), { at: [1] });
    await tick();
    const id = idAt(editor, 1);
    setVoidProps(editor, id, { display: 'inline' });
    await tick();
    setBlockMeta(editor, id, { align: 'left' });
    await tick();
    expect(voidProps(editor.children[1] as never)).toEqual({ nodeType: 'void', itemId: 'item00000000001', display: 'inline' });
    expect((editor.children[1] as { meta?: unknown }).meta).toEqual({ align: 'left' });
    editor.undo();
    expect((editor.children[1] as { meta?: unknown }).meta).toBeUndefined();
    editor.undo();
    expect(voidProps(editor.children[1] as never).display).toBe('card');
  });

  it('a picked block replaces an empty line and goes after a line with text, keeping its depth', () => {
    const editor = editorOf([['Paragraph', ''], ['Paragraph', 'words']]);
    placeBlock(editor, 'b0', internalLinkBlock({ id: 'page00000000001', name: 'Plans' }));
    placeBlock(editor, 'b1', taskLinkBlock({ id: 'task00000000001', list: 'list00000000001', title: 'Call' }));
    expect(types(editor)).toEqual(['InternalLink', 'Paragraph', 'InternalLink']);
    expect(voidProps(editor.children[0] as never)).toEqual({ nodeType: 'void', linkedId: 'page00000000001', title: 'Plans' });
    expect(voidProps(editor.children[2] as never)).toEqual({ nodeType: 'void', taskId: 'task00000000001', listId: 'list00000000001', title: 'Call' });
    expect(editor.selection?.anchor.path[0]).toBe(2);
    expect(Node.string(editor.children[1] as Node)).toBe('words');
  });

  it('Make inline copy swaps an embedded image file for an image block in one undo step', async () => {
    const editor = editorOf([['Paragraph', 'a']]);
    Transforms.insertNodes(editor, itemEmbedBlock('file00000000001'), { at: [1] });
    const id = idAt(editor, 1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    inlineReferenceOfFile.mockResolvedValueOnce(SHA);
    expect(await makeInlineCopy(editor, id, { id: 'file00000000001', name: 'p.png', size: 5 })).toBe(true);
    expect(types(editor)).toEqual(['Paragraph', 'Image']);
    expect(voidProps(editor.children[1] as never)).toMatchObject({ src: SHA, name: 'p.png', size: 5, fit: 'contain' });
    editor.undo();
    expect(types(editor)).toEqual(['Paragraph', 'ItemEmbed']);
  });
});
