/**
 * @file DuplicatesView.test.tsx
 * @description Tests the Duplicates view: the three tabs and their counts, the suggested copy and its ring, Keep this one and Keep suggested with Undo, Not duplicates, choosing shots in the Similar tab, Keep all suggested over every page, showing all copies of an identical group, and the status line.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const api = {
  fetchDuplicates: vi.fn(),
  fetchPhotoGroups: vi.fn(),
  fetchDuplicateSummary: vi.fn(),
  keepOneDuplicate: vi.fn(),
  keepPhoto: vi.fn(),
  dismissPhotos: vi.fn(),
};
vi.mock('@/api/browseApi', () => ({
  fetchDuplicates: (...a: unknown[]) => api.fetchDuplicates(...a),
  fetchPhotoGroups: (...a: unknown[]) => api.fetchPhotoGroups(...a),
  fetchDuplicateSummary: (...a: unknown[]) => api.fetchDuplicateSummary(...a),
  keepOneDuplicate: (...a: unknown[]) => api.keepOneDuplicate(...a),
  keepPhoto: (...a: unknown[]) => api.keepPhoto(...a),
  dismissPhotos: (...a: unknown[]) => api.dismissPhotos(...a),
}));
const stage = vi.hoisted(() => ({ text: null as string | null }));
vi.mock('@/stores/stageStatsStore', () => ({ useStageText: (text: string | null) => void (stage.text = text) }));
vi.mock('@/items/children/Thumb', () => ({ Thumb: () => <img alt="" /> }));
const addToast = vi.fn((...args: unknown[]) => (args.length >= 0 ? 't1' : ''));
const removeToast = vi.fn();
vi.mock('@frameer/components', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@frameer/components')>()),
  toastError: vi.fn(),
  useToastStore: { getState: () => ({ addToast, removeToast }) },
}));

const { DuplicatesView } = await import('./DuplicatesView');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');
const { useItemsStore } = await import('@/stores/itemsStore');

const photo = (id: string, name: string, extra: Record<string, unknown> = {}) =>
  makeItem({ id, type: 'file', name, mime: 'image/jpeg', takenAt: '2026-11-08 14:02:00.000Z', takenLocal: '2026-11-08 14:02:00.000Z', meta: { width: 4000, height: 3000 }, size: 2048, ...extra });
const facts = (extra: Record<string, unknown> = {}) => ({ pixels: 12e6, favorite: false, albums: 0, date: true, gps: true, ...extra });

const same = { id: 'a', kind: 'same', suggested: 'a', count: 2, bytes: 1_000_000, items: [photo('a', 'IMG_1.heic', { mime: 'image/heic' }), photo('b', 'IMG_1.jpg')], facts: [facts({ albums: 2, favorite: true }), facts({ date: false, gps: false })] };
const similar = { id: 's1', kind: 'similar', suggested: 's2', count: 3, bytes: 500, items: [photo('s1', 'a.jpg'), photo('s2', 'b.jpg'), photo('s3', 'c.jpg', { takenAt: '2026-11-08 14:02:04.000Z', takenLocal: '2026-11-08 14:02:04.000Z' })], facts: [facts(), facts(), facts()] };
const identical = { blob: 'b1', sha256: 'aa', size: 2048, count: 3, suggested: 'i1', items: [photo('i1', 'one.jpg'), photo('i2', 'two.jpg')] };

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  addToast.mockReset();
  addToast.mockReturnValue('t1');
  stage.text = null;
  api.fetchDuplicateSummary.mockResolvedValue({ identical: { groups: 0, bytes: 0 }, same: { groups: 19, bytes: 1_700_000_000 }, similar: { groups: 8, bytes: 800_000_000 }, capped: false });
  api.fetchPhotoGroups.mockImplementation((_w: string, kind: string) => Promise.resolve({ groups: [kind === 'same' ? same : similar], nextCursor: null }));
  api.fetchDuplicates.mockResolvedValue({ groups: [identical], nextCursor: null });
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
});

describe('DuplicatesView', () => {
  it('opens on the first tab that has groups: Identical when it has some, with the same count everywhere', async () => {
    api.fetchDuplicateSummary.mockResolvedValue({ identical: { groups: 4, bytes: 0 }, same: { groups: 19, bytes: 1_700_000_000 }, similar: { groups: 8, bytes: 800_000_000 }, capped: false });
    render(<DuplicatesView />);
    await waitFor(() => expect(screen.getByRole('tab', { name: /Identical/ })).toHaveAttribute('aria-selected', 'true'));
    expect(await screen.findByTestId('duplicate-group')).toHaveTextContent('Identical · 3 files');
    // Identical copies share one stored copy (the tab's note says so), so no space figure stands beside it.
    expect(stage.text).toBe('31 groups');
  });

  it('opens on Same photo (the first tab with groups here) with the suggested copy ringed, the tab counts and the status line', async () => {
    render(<DuplicatesView />);
    const card = await screen.findByTestId('duplicate-group');
    expect(card).toHaveTextContent('Same photo · 2 files');
    const copies = within(card).getAllByTestId('duplicate-copy');
    expect(copies[0]).toHaveAttribute('data-suggested', 'true');
    expect(copies[0]).toHaveTextContent('In 2 albums · Favorite');
    expect(copies[1]).toHaveTextContent('No date or place');
    expect(copies[0]).toHaveTextContent('Suggested');
    expect(screen.getByRole('tab', { name: /Same photo/ })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(screen.getByRole('tab', { name: /Identical/ })).toHaveTextContent('0'));
    expect(screen.getByRole('tab', { name: /Similar/ })).toHaveTextContent('8');
    expect(stage.text).toBe('27 groups · 2.3 GB can be freed');
  });

  it('opens Quick Look over the group so its copies can be compared before one is kept', async () => {
    const { useQuickLookStore } = await import('@/stores/quickLookStore');
    render(<DuplicatesView />);
    const card = await screen.findByTestId('duplicate-group');
    fireEvent.click(within(card).getAllByTestId('duplicate-preview')[1] as HTMLElement);
    const state = useQuickLookStore.getState();
    expect(state.open).toBe(true);
    expect(state.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(state.items[state.index]?.id).toBe('b');
    state.close();
  });

  it('Keep this one trashes the others of a same-photo group and offers an undo', async () => {
    api.keepPhoto.mockResolvedValue(['b']);
    const restore = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(useItemsStore.getState(), 'restoreItem').mockImplementation(restore);
    render(<DuplicatesView />);
    await screen.findByTestId('duplicate-group');
    // The server's later counts are slow: only the optimistic count is shown below.
    api.fetchDuplicateSummary.mockReturnValue(new Promise(() => undefined));
    fireEvent.click(await screen.findByRole('button', { name: 'Keep IMG_1.jpg, trash the other copies' }));
    await waitFor(() => expect(screen.queryByTestId('duplicate-group')).not.toBeInTheDocument());
    expect(api.keepPhoto).toHaveBeenCalledWith('b', ['a']);
    // The tab's count follows the action at once (the summary mock still answers 19).
    expect(screen.getByRole('tab', { name: /Same photo/ })).toHaveTextContent('18');
    const toast = addToast.mock.calls[0]?.[0] as { message: string; onUndo: () => void };
    expect(toast.message).toBe('Moved 1 copy to the trash');
    act(() => toast.onUndo());
    // The group and the count are back at once, before the server has restored the copies.
    expect(screen.getByTestId('duplicate-group')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Same photo/ })).toHaveTextContent('19');
    await waitFor(() => expect(restore).toHaveBeenCalledWith('b'));
  });

  it('Keep suggested keeps the ringed copy; Not duplicates hides the group', async () => {
    api.keepPhoto.mockResolvedValue(['b']);
    render(<DuplicatesView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Keep suggested' }));
    await waitFor(() => expect(api.keepPhoto).toHaveBeenCalledWith('a', ['b']));
    api.dismissPhotos.mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole('tab', { name: /Similar/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Not similar' }));
    await waitFor(() => expect(api.dismissPhotos).toHaveBeenCalledWith('w', ['s1', 's2', 's3']));
    await waitFor(() => expect(screen.getByTestId('duplicates-empty')).toBeInTheDocument());
  });

  it('the Similar tab titles the group and lets you keep more than one shot', async () => {
    api.keepPhoto.mockResolvedValue(['s3']);
    render(<DuplicatesView />);
    fireEvent.click(screen.getByRole('tab', { name: /Similar/ }));
    const card = await screen.findByTestId('similar-group');
    expect(card).toHaveTextContent('3 shots in 4 seconds');
    const shots = within(card).getAllByTestId('similar-shot');
    expect(shots.map((s) => s.getAttribute('data-pressed'))).toEqual(['false', 'true', 'false']);
    fireEvent.click(within(card).getByRole('button', { name: 'Keep the ringed one' }));
    await waitFor(() => expect(api.keepPhoto).toHaveBeenCalledWith('s2', ['s1', 's3']));
  });

  it('a second shot kept changes the button and the trashed set', async () => {
    api.keepPhoto.mockResolvedValue(['s3']);
    render(<DuplicatesView />);
    fireEvent.click(screen.getByRole('tab', { name: /Similar/ }));
    const card = await screen.findByTestId('similar-group');
    fireEvent.click(within(card).getAllByTestId('similar-shot')[0] as HTMLElement);
    fireEvent.click(within(card).getByRole('button', { name: 'Keep 2 selected' }));
    await waitFor(() => expect(api.keepPhoto).toHaveBeenCalledWith('s1', ['s3']));
  });

  it('Identical shows the files of one blob, loads all of them, and keeps one', async () => {
    api.fetchDuplicates.mockImplementation((_w: string, _c?: string, blob?: string) =>
      Promise.resolve({ groups: [blob ? { ...identical, items: [...identical.items, photo('i3', 'three.jpg')] } : identical], nextCursor: null }),
    );
    api.keepOneDuplicate.mockResolvedValue(['i2', 'i3']);
    render(<DuplicatesView />);
    fireEvent.click(screen.getByRole('tab', { name: /Identical/ }));
    const card = await screen.findByTestId('duplicate-group');
    expect(card).toHaveTextContent('Identical · 3 files');
    fireEvent.click(within(card).getByRole('button', { name: 'Show all 3' }));
    await waitFor(() => expect(within(screen.getByTestId('duplicate-group')).getAllByTestId('duplicate-copy')).toHaveLength(3));
    fireEvent.click(screen.getByRole('button', { name: 'Keep one.jpg, trash the other copies' }));
    await waitFor(() => expect(api.keepOneDuplicate).toHaveBeenCalledWith('i1'));
  });

  it('Keep all suggested walks every page of the tab', async () => {
    const second = { ...same, id: 'c', suggested: 'c', items: [photo('c', 'c.heic'), photo('d', 'd.jpg')], facts: [facts(), facts()] };
    api.fetchPhotoGroups.mockImplementation((_w: string, _k: string, cursor?: string) =>
      Promise.resolve(cursor ? { groups: [second], nextCursor: null } : { groups: [same], nextCursor: 'next' }),
    );
    api.keepPhoto.mockResolvedValueOnce(['b']).mockResolvedValueOnce(['d']);
    render(<DuplicatesView />);
    await screen.findByTestId('duplicate-group');
    fireEvent.click(screen.getByRole('button', { name: 'Keep all suggested' }));
    await waitFor(() => expect(api.keepPhoto).toHaveBeenCalledTimes(2));
    expect(api.keepPhoto).toHaveBeenNthCalledWith(1, 'a', ['b']);
    expect(api.keepPhoto).toHaveBeenNthCalledWith(2, 'c', ['d']);
    await waitFor(() => expect(screen.getByTestId('duplicates-empty')).toBeInTheDocument());
    expect((addToast.mock.calls[0]?.[0] as { message: string }).message).toBe('Moved 2 copies to the trash');
  });

  it('says so when the lookup fails', async () => {
    api.fetchPhotoGroups.mockRejectedValue(new Error('offline'));
    render(<DuplicatesView />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not look for duplicates');
  });
});
