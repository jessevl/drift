/**
 * @file BlockEditor.test.tsx
 * @description The page's own keys on the mounted editor: a key that belongs to a word being composed is left to the IME (Tab
 * does not indent a code line, a mark key marks nothing); the same keys act when
 * nothing is being composed.
 */
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Editor, Node, Transforms } from 'slate';
import { blockMapToSlate } from './adapter';
import { BlockEditor } from './BlockEditor';

// jsdom has no isContentEditable, which slate-react reads to tell its own keys from a field's inside the page.
Object.defineProperty(HTMLElement.prototype, 'isContentEditable', {
  configurable: true,
  get(this: HTMLElement) {
    return this.closest('[contenteditable="true"]') !== null;
  },
});

function mount() {
  const doc = { c: { id: 'c', type: 'Code', meta: { order: 0, depth: 0 }, value: [{ id: 'ce', type: 'code', props: { nodeType: 'block', language: '' }, children: [{ text: 'x = 1' }] }] } };
  let mounted: Editor | null = null;
  render(<BlockEditor initialValue={blockMapToSlate(doc).nodes} onMount={(editor) => (mounted = editor)} testId="page" />);
  const root = document.querySelector<HTMLElement>('[data-testid="page"]');
  if (!root || !mounted) throw new Error('no editor');
  const editor: Editor = mounted;
  Transforms.select(editor, Editor.start(editor, [0]));
  return { editor, root };
}

describe('BlockEditor keys', () => {
  it('leaves Tab and the mark keys to the IME while a word is being composed', () => {
    const { editor, root } = mount();
    fireEvent.keyDown(root, { key: 'Tab', isComposing: true });
    expect(Node.string(editor)).toBe('x = 1');
    Transforms.select(editor, Editor.range(editor, [0]));
    fireEvent.keyDown(root, { key: 'b', ctrlKey: true, isComposing: true });
    expect((Editor.marks(editor) as Record<string, unknown> | null)?.bold).toBeUndefined();
  });

  it('indents a code line with Tab and marks with Ctrl+B when nothing is composed', () => {
    const { editor, root } = mount();
    fireEvent.keyDown(root, { key: 'Tab' });
    expect(Node.string(editor)).toBe('  x = 1');
    Transforms.select(editor, Editor.range(editor, [0]));
    fireEvent.keyDown(root, { key: 'b', ctrlKey: true });
    expect((Editor.marks(editor) as Record<string, unknown> | null)?.bold).toBe(true);
  });
});
