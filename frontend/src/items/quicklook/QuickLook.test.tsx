/**
 * @file QuickLook.test.tsx
 * @description Tests what Quick Look puts in its body and how its dialog is named (no native extension): a page folder shows its index page's preview, a folder without an index shows the folder preview and a file nothing renders the card; the I key toggles the floating info panel; E turns a photo into edit mode in place, and leaving it after a save shows the new version on the same photo.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useQuickLookStore } from '@/stores/quickLookStore';
import { makeItem } from '@/test-utils/items';

vi.mock('@/features/pages/PageSlots', () => ({
  PreviewSlot: ({ itemId }: { itemId: string }) => <div data-testid="page-preview">{itemId}</div>,
  EmbedSlot: () => null,
}));
vi.mock('@/items/preview/ItemCard', () => ({ ItemCard: ({ item }: { item: { name: string } }) => <div data-testid="item-card">{item.name}</div> }));
vi.mock('@/items/preview/FolderPreview', () => ({ FolderPreview: ({ item }: { item: { name: string } }) => <div data-testid="folder-preview">{item.name}</div> }));
vi.mock('./QuickLookHeader', () => ({ QuickLookHeader: () => null }));
vi.mock('./Filmstrip', () => ({ Filmstrip: () => null }));
vi.mock('@/app/shell/panels/InfoPanel', () => ({ InfoCard: () => <div data-testid="info-drawer" /> }));
vi.mock('./preload', () => ({ preloadNeighbours: () => undefined }));
vi.mock('@/items/preview/FileViewer', () => ({ FileViewerFrame: ({ item }: { item: { currentVersion: string } }) => <div data-testid="file-frame">{item.currentVersion}</div> }));
vi.mock('@/items/edit/photoEditorChunk', () => ({ preloadPhotoEditor: () => undefined }));
vi.mock('@/items/edit/EditorHost', () => ({
  EditorHost: ({ onClose }: { onClose: (saved?: { version: string; name: string; mime: string }) => void }) => (
    <div data-testid="photo-editor">
      <button type="button" onClick={() => onClose()}>
        Cancel
      </button>
      <button type="button" onClick={() => onClose({ version: 'v2', name: 'beach.jpg', mime: 'image/jpeg' })}>
        Done
      </button>
    </div>
  ),
}));

const { QuickLook } = await import('./QuickLook');

function openOn(item: ReturnType<typeof makeItem>) {
  act(() => useQuickLookStore.getState().openFor([item], item.id));
}

describe('QuickLook body', () => {
  beforeEach(() => act(() => useQuickLookStore.getState().close()));

  it('shows a page folder as its index page', async () => {
    render(<QuickLook />);
    openOn(makeItem({ id: 'pf', type: 'folder', name: 'Budget', index: 'idx', nativeCount: 3 }));
    expect(await screen.findByTestId('page-preview')).toHaveTextContent('idx');
    expect(screen.queryByTestId('item-card')).toBeNull();
  });

  it('names the dialog without a native extension, and with a file\'s own', () => {
    render(<QuickLook />);
    openOn(makeItem({ id: 'pg', type: 'page', name: 'Pancakes.dpage' }));
    expect(screen.getByRole('dialog', { name: 'Quick Look: Pancakes' })).toBeInTheDocument();
    openOn(makeItem({ id: 'z', type: 'file', name: 'notes.zip', mime: 'application/zip' }));
    expect(screen.getByRole('dialog', { name: 'Quick Look: notes.zip' })).toBeInTheDocument();
  });

  it('shows a plain folder as its folder preview', () => {
    render(<QuickLook />);
    openOn(makeItem({ id: 'f', type: 'folder', name: 'Plain' }));
    expect(screen.getByTestId('folder-preview')).toHaveTextContent('Plain');
    expect(screen.queryByTestId('item-card')).toBeNull();
  });

  it('toggles the floating info panel with the I key', () => {
    render(<QuickLook />);
    openOn(makeItem({ id: 'f', type: 'folder', name: 'Plain' }));
    expect(screen.queryByTestId('info-drawer')).toBeNull();
    fireEvent.keyDown(screen.getByTestId('quicklook'), { key: 'i' });
    expect(screen.getByTestId('info-drawer')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByTestId('quicklook'), { key: 'I' });
    expect(screen.queryByTestId('info-drawer')).toBeNull();
  });
});

describe('QuickLook edit mode', () => {
  beforeEach(() => act(() => useQuickLookStore.getState().close()));
  const photo = () => makeItem({ id: 'p', type: 'file', name: 'beach.heic', mime: 'image/heic', currentVersion: 'v1' });

  it('edits a photo in place with E and comes back to it with the saved version', () => {
    render(<QuickLook />);
    openOn(photo());
    expect(screen.getByTestId('file-frame')).toHaveTextContent('v1');
    fireEvent.keyDown(screen.getByTestId('quicklook'), { key: 'e' });
    expect(screen.getByTestId('photo-editor')).toBeInTheDocument();
    expect(screen.queryByTestId('file-frame')).toBeNull();
    expect(screen.getByTestId('quicklook')).toHaveAttribute('data-editing', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByTestId('photo-editor')).toBeNull();
    expect(screen.getByTestId('file-frame')).toHaveTextContent('v2');
    expect(useQuickLookStore.getState().items[0]).toMatchObject({ id: 'p', currentVersion: 'v2', name: 'beach.jpg', mime: 'image/jpeg' });
  });

  it('leaves the photo as it was on Cancel, and E does nothing for a file the editor does not open', () => {
    render(<QuickLook />);
    openOn(photo());
    fireEvent.keyDown(screen.getByTestId('quicklook'), { key: 'E' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('file-frame')).toHaveTextContent('v1');
    act(() => useQuickLookStore.getState().close());
    openOn(makeItem({ id: 'z', type: 'file', name: 'notes.zip', mime: 'application/zip' }));
    fireEvent.keyDown(screen.getByTestId('quicklook'), { key: 'e' });
    expect(screen.queryByTestId('photo-editor')).toBeNull();
  });
});
