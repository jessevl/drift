/**
 * @file QuickLookZoom.test.tsx
 * @description Quick Look's Escape with a zoomed picture: the first Esc goes back to fit, the next one closes. A photo that tells Quick Look its true scale at fit zooms in real pixels from the keys: + to the next stop, 1 to 100 %, Z between fit and 100 %, 0 to fit.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useQuickLookStore } from '@/stores/quickLookStore';
import { makeItem } from '@/test-utils/items';

vi.mock('./QuickLookHeader', () => ({ QuickLookHeader: () => null }));
vi.mock('./Filmstrip', () => ({ Filmstrip: () => null }));
vi.mock('./preload', () => ({ preloadNeighbours: () => undefined }));
vi.mock('@/app/shell/panels/InfoPanel', () => ({ InfoCard: () => null }));
/** The true scale at fit the mocked photo reports (a photo fitted at 25 %), or null for a viewer without one. */
const reported: { scale: number | null } = { scale: null };

vi.mock('@/items/preview/FileViewer', async () => {
  const { useViewerHost } = await import('@/items/preview/viewerHost');
  return {
    FileViewerFrame: ({ zoom, onZoomChange }: { zoom: number; onZoomChange: (zoom: number) => void }) => {
      const host = useViewerHost();
      useEffect(() => host?.setFitScale(reported.scale), [host]);
      return (
        <button type="button" data-testid="zoom" onClick={() => onZoomChange(3)}>
          {zoom}
        </button>
      );
    },
  };
});

const { QuickLook } = await import('./QuickLook');

describe('QuickLook Escape', () => {
  it('goes back to fit before it closes', () => {
    render(<QuickLook />);
    const photo = makeItem({ id: 'p', type: 'file', name: 'beach.jpg', mime: 'image/jpeg', currentVersion: 'v1' });
    act(() => useQuickLookStore.getState().openFor([photo], photo.id));
    fireEvent.click(screen.getByTestId('zoom'));
    expect(screen.getByTestId('zoom')).toHaveTextContent('3');
    fireEvent.keyDown(screen.getByTestId('quicklook'), { key: 'Escape' });
    expect(screen.getByTestId('zoom')).toHaveTextContent('1');
    fireEvent.keyDown(screen.getByTestId('quicklook'), { key: 'Escape' });
    expect(screen.queryByTestId('quicklook')).toBeNull();
  });

  it('zooms a photo in real pixels from the keys', () => {
    reported.scale = 0.25;
    render(<QuickLook />);
    const photo = makeItem({ id: 'q', type: 'file', name: 'hill.jpg', mime: 'image/jpeg', currentVersion: 'v1' });
    act(() => useQuickLookStore.getState().openFor([photo], photo.id));
    const dialog = screen.getByTestId('quicklook');
    const press = (key: string) => fireEvent.keyDown(dialog, { key });
    press('+');
    // From fit (25 %) the next stop is 50 %: twice fit.
    expect(screen.getByTestId('zoom')).toHaveTextContent('2');
    press('1');
    expect(screen.getByTestId('zoom')).toHaveTextContent('4');
    press('z');
    expect(screen.getByTestId('zoom')).toHaveTextContent('1');
    press('z');
    expect(screen.getByTestId('zoom')).toHaveTextContent('4');
    press('0');
    expect(screen.getByTestId('zoom')).toHaveTextContent('1');
    act(() => useQuickLookStore.getState().close());
    reported.scale = null;
  });
});
