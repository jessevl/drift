/**
 * @file SelectionPill.phone.test.tsx
 * @description Tests the phone photo selection pill: Share sits beside Favorite, Add to album, More and Delete; it sends the pictures where the browser shares files, otherwise opens one photo's Share dialog or, for several, the sheet with Download.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import type { ItemCommands } from './actions/useItemCommands';

vi.mock('@frameer/shell/useShellMode', () => ({ useIsMobile: () => true }));
const sendFiles = vi.fn();
let canSend = false;
vi.mock('./actions/sendFiles', () => ({ canSendFiles: () => canSend, sendFiles: (items: unknown) => sendFiles(items) }));

const { SelectionPill } = await import('./SelectionPill');

const photos = [makeItem({ id: 'a', type: 'file', mime: 'image/jpeg', name: 'a.jpg' }), makeItem({ id: 'b', type: 'file', mime: 'image/jpeg', name: 'b.jpg' })];

describe('SelectionPill on a phone (photos)', () => {
  afterEach(() => {
    canSend = false;
    sendFiles.mockReset();
  });

  it('has Favorite, Add to album, Share, More and Delete', () => {
    render(<SelectionPill photos items={photos} commands={{} as ItemCommands} onClear={vi.fn()} onAddToAlbum={vi.fn()} />);
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Clear', 'Favorite', 'Add to album', 'Share', 'More actions', 'Delete']);
  });

  it('rests in Frameer\'s place just above the tab bar, not 168 px up', () => {
    render(<SelectionPill photos items={photos} commands={{} as ItemCommands} onClear={vi.fn()} />);
    expect(screen.getByTestId('selection-pill').className).not.toMatch(/bottom-\[168px\]/);
  });

  it('sends the pictures through the share sheet where files can be shared', () => {
    canSend = true;
    render(<SelectionPill photos items={photos} commands={{} as ItemCommands} onClear={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(sendFiles).toHaveBeenCalledWith(photos);
  });

  it('opens the Share dialog for one photo, and the sheet with Download for several, where it cannot', () => {
    const share = vi.fn();
    const first = photos.slice(0, 1);
    const { unmount } = render(<SelectionPill photos items={first} commands={{ share } as unknown as ItemCommands} onClear={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(share).toHaveBeenCalledWith(first[0]);
    unmount();
    render(<SelectionPill photos items={photos} commands={{ share } as unknown as ItemCommands} onClear={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(screen.getByRole('menuitem', { name: 'Download' })).toBeInTheDocument();
  });
});

describe('SelectionPill on a phone (an album)', () => {
  it('puts the row action in Add to album\'s place and the others first in More', () => {
    const remove = vi.fn();
    const cover = vi.fn();
    const own = [
      { id: 'cover', label: 'Use as cover', icon: 'cover' as const, onClick: cover },
      { id: 'remove', label: 'Remove from album', icon: 'minus' as const, onClick: remove, row: true },
    ];
    render(<SelectionPill photos items={photos} commands={{} as ItemCommands} onClear={vi.fn()} onAddToAlbum={vi.fn()} own={own} />);
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Clear', 'Favorite', 'Remove from album', 'Share', 'More actions', 'Delete']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove from album' }));
    expect(remove).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Use as cover', 'Download', 'Add to album']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Use as cover' }));
    expect(cover).toHaveBeenCalled();
  });
});

describe('SelectionPill on a phone (files)', () => {
  it('keeps Download and Tag in More, so five 44 px buttons and the count fit 390 px', () => {
    const one = [makeItem({ id: 'f', type: 'file', mime: 'application/pdf', name: 'f.pdf' })];
    render(<SelectionPill items={one} commands={{} as ItemCommands} onClear={vi.fn()} />);
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Clear', 'Share', 'Move', 'Star', 'More actions', 'Delete']);
  });
});
