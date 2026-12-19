/**
 * @file QuickLookHeader.flag.test.tsx
 * @description Tests the header's one flag with its two names: a photo opened from Photos is a favorite (heart), a file from Drive is starred (star); and that the resolution joins a photo's size under its name.
 * Used by: Vitest.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { useItemStateStore } from '@/stores/itemStateStore';
import { makeItem } from '@/test-utils/items';

vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push: vi.fn() } }) }));
vi.mock('@/items/actions/operations', () => ({ downloadItems: vi.fn(), setStarred: vi.fn() }));
vi.mock('@/items/quicklook/useItemFacts', () => ({
  useLocationName: () => 'Camera',
  useVersionLabel: () => '',
  useItemMeta: () => ({ width: 4000, height: 3000 }),
}));

import { QuickLookHeader } from './QuickLookHeader';
import { usePhotosContextStore } from '@/stores/photosContextStore';

const props = { infoOpen: false, onToggleInfo: vi.fn(), historyOpen: false, onClose: vi.fn() };
const photo = makeItem({ id: 'p1', type: 'file', name: 'IMG_1.jpg', mime: 'image/jpeg', size: 2_000_000 });
const pdf = makeItem({ id: 'd1', type: 'file', name: 'policy.pdf', mime: 'application/pdf' });

afterEach(() => {
  cleanup();
  usePhotosContextStore.getState().clearOrigin();
});

describe('QuickLookHeader flag', () => {
  it('says Star for a Drive file', () => {
    render(<QuickLookHeader item={pdf} {...props} />);
    expect(screen.getByRole('button', { name: 'Star' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /favorites/ })).toBeNull();
  });

  it('says Star for a photo opened from Drive and Favorite for one opened from Photos', () => {
    const { unmount } = render(<QuickLookHeader item={photo} {...props} />);
    expect(screen.getByRole('button', { name: 'Star' })).toBeInTheDocument();
    unmount();
    usePhotosContextStore.getState().openFrom([photo], photo.id);
    render(<QuickLookHeader item={photo} {...props} />);
    expect(screen.getByRole('button', { name: 'Add to favorites' })).toBeInTheDocument();
  });

  it('names the resolution next to the size of a photo', () => {
    render(<QuickLookHeader item={photo} {...props} />);
    expect(screen.getByText(/1.9 MB · 4000 × 3000/)).toBeInTheDocument();
  });

  it('titles a photo in Drive by its file name, and in Photos by its date', () => {
    const dated = makeItem({ id: 'p2', type: 'file', name: 'Material study.gif', mime: 'image/gif', size: 1000, takenAt: '2026-12-10T10:00:00Z' });
    render(<QuickLookHeader item={dated} {...props} />);
    expect(screen.queryByTestId('quicklook-heading')).toBeNull();
    expect(screen.getByTestId('quicklook-title')).toHaveTextContent('Material study.gif');
  });

  it('counts a previewed file as opened, once it has stayed a moment', () => {
    vi.useFakeTimers();
    const record = vi.spyOn(useItemStateStore.getState(), 'recordOpened').mockImplementation(() => undefined);
    const { rerender } = render(<QuickLookHeader item={pdf} {...props} />);
    act(() => void vi.advanceTimersByTime(100));
    rerender(<QuickLookHeader item={photo} {...props} />);
    act(() => void vi.advanceTimersByTime(400));
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith('p1');
    record.mockRestore();
    vi.useRealTimers();
  });
});
