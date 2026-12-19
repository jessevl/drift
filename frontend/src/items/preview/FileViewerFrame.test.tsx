/**
 * @file FileViewerFrame.test.tsx
 * @description Tests the Quick Look frame: markdown renders first with an Edit/Preview toggle, plain text opens straight in the editor, a Word file offers Edit, which opens its editor view.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

vi.mock('../edit/EditorHost', () => ({ EditorHost: () => <div data-testid="text-editor" /> }));
vi.mock('./useFileSource', () => ({ useFileSource: () => ({ status: 'ready', source: {} }) }));
const push = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push } }) }));
vi.mock('./viewers/MarkdownViewer', () => ({ MarkdownViewer: () => <div data-testid="viewer-markdown" /> }));

const { FileViewerFrame } = await import('./FileViewer');
const { useSyncStore } = await import('@/stores/syncStore');

const docx = makeItem({ id: 'doc1', name: 'plan.docx', type: 'file', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 10 });

describe('FileViewerFrame with the document editor', () => {
  beforeEach(() => {
    push.mockReset();
    useSyncStore.setState({ isOnline: true });
  });

  it('offers Edit for a Word file, which opens the file in the editor view', () => {
    render(<FileViewerFrame item={docx} zoom={1} onZoomChange={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(push).toHaveBeenCalledWith('/i/doc1');
  });

  it('offers no editor for an OpenDocument file, only its preview', () => {
    const odt = makeItem({ id: 'odt1', name: 'letter.odt', type: 'file', mime: 'application/vnd.oasis.opendocument.text', size: 10 });
    render(<FileViewerFrame item={odt} zoom={1} onZoomChange={() => undefined} />);
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});

describe('FileViewerFrame', () => {
  it('renders markdown first and toggles to the editor and back', async () => {
    render(<FileViewerFrame item={makeItem({ id: 'f1', name: 'readme.md', type: 'file', mime: 'text/markdown', size: 10 })} zoom={1} onZoomChange={() => undefined} />);
    expect(await screen.findByTestId('viewer-markdown')).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Edit' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(screen.getByTestId('text-editor')).toBeInTheDocument();
    expect(screen.queryByTestId('viewer-markdown')).toBeNull();
    const back = screen.getByRole('button', { name: 'Preview' });
    expect(back).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(back);
    expect(await screen.findByTestId('viewer-markdown')).toBeInTheDocument();
  });

  it('draws its buttons light on the always-dark Quick Look overlay, so light mode keeps them readable', async () => {
    render(<FileViewerFrame item={makeItem({ id: 'f3', name: 'readme.md', type: 'file', mime: 'text/markdown', size: 10 })} zoom={1} onZoomChange={() => undefined} />);
    const toggle = await screen.findByRole('button', { name: 'Edit' });
    expect(toggle.className).toContain('text-white');
    expect(toggle.className).not.toContain('var(--ink)');
  });

  it('opens plain text in the editor without a toggle', () => {
    render(<FileViewerFrame item={makeItem({ id: 'f2', name: 'a.json', type: 'file', mime: 'application/json', size: 10 })} zoom={1} onZoomChange={() => undefined} />);
    expect(screen.getByTestId('text-editor')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('sizes the pane by kind: a text column, a wider page, no pane for pictures', () => {
    const layoutOf = (name: string, mime: string) => {
      const { unmount } = render(<FileViewerFrame item={makeItem({ id: name, name, type: 'file', mime, size: 10 })} zoom={1} onZoomChange={() => undefined} />);
      const layout = screen.getByTestId('file-frame').getAttribute('data-layout');
      unmount();
      return layout;
    };
    expect(layoutOf('a.txt', 'text/plain')).toBe('reading');
    expect(layoutOf('a.pdf', 'application/pdf')).toBe('wide');
    expect(layoutOf('a.png', 'image/png')).toBe('fit');
    // A format nothing renders is its card alone, with no pane around it.
    expect(layoutOf('a.bin', 'application/octet-stream')).toBe('card');
  });
});
