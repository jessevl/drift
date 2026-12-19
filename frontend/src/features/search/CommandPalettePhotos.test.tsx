/**
 * @file CommandPalettePhotos.test.tsx
 * @description Tests the palette's Photos scope: it searches like Photos' own field (words first, then "By picture" with a heading that says the photos show the words, no AI mark), offers Photos' filters (By picture, Favorites, Videos, Screenshots, Places, No location) as pressed pills that Alt+1, Alt+2, … press too, says what it searches in the field, and leads to the same search in Photos. The All list's picture group says so too.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const nav = { goToItem: vi.fn(), router: { history: { push: vi.fn() }, state: { location: { pathname: '/drive' } } } };
const fetchMedia = vi.fn();
const searchByMeaning = vi.fn();
const ai = vi.hoisted(() => ({ pictures: true }));

vi.mock('@/app/useRouterNavigation', () => ({ useRouterNavigation: () => nav }));
vi.mock('@/app/shell/useCreate', () => ({ useCreate: () => ({ run: vi.fn() }) }));
vi.mock('@/api/searchApi', () => ({ searchWorkspace: () => Promise.resolve({ items: [], tasks: [] }) }));
vi.mock('@/api/mediaApi', () => ({ fetchMedia: (...args: unknown[]) => fetchMedia(...args) }));
vi.mock('@/api/compassApi', () => ({ searchByMeaning: (...args: unknown[]) => searchByMeaning(...args) }));
vi.mock('@/api/facesApi', () => ({ fetchPeopleSettings: () => Promise.resolve({ enabled: false }), fetchPeopleList: () => Promise.resolve({ people: [] }) }));
vi.mock('@/stores/compassStore', () => ({ useAiFeature: (feature: string) => feature === 'pictures' && ai.pictures }));

const { CommandPalette } = await import('./CommandPalette');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');
const { useUIStore } = await import('@/stores/uiStore');

const field = () => screen.getByRole('combobox');
const photo = (id: string) => makeItem({ id, name: `${id}.jpg`, mime: 'image/jpeg', takenAt: '2024-06-12 10:00:00.000Z', thumbs: { s: `${id}-s.webp` } });
const lastRequest = () => fetchMedia.mock.calls.at(-1)?.[0] as Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  ai.pictures = true;
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
  useUIStore.setState({ paletteQuery: '', paletteFilters: {} });
  // Words find "beach-day"; the picture search finds IMG_7 (and beach-day, which is not repeated).
  fetchMedia.mockImplementation((request: { pic?: string }) => Promise.resolve({ items: request.pic === 'only' ? [photo('beach-day'), photo('IMG_7')] : [photo('beach-day')], nextCursor: null, prevCursor: null }));
  searchByMeaning.mockImplementation((_w: string, q: string, kind: string) => Promise.resolve(kind === 'pictures' ? [{ id: 'IMG_7', name: 'IMG_7.jpg', type: 'file', mime: 'image/jpeg', score: 0.1 }] : []));
});

function openPhotos() {
  render(<CommandPalette open onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: 'Photos' }));
}

describe('the Photos scope', () => {
  it('lists the word matches first, then the photos found by picture under a heading that says so', async () => {
    openPhotos();
    expect(field()).toHaveAttribute('placeholder', 'Search photos: place, month, what is in them');
    fireEvent.change(field(), { target: { value: 'beach' } });
    const byPicture = await screen.findByRole('group', { name: 'By picture: photos that show beach' });
    expect(within(byPicture).getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('IMG_7')]);
    expect(screen.getByTestId('by-picture-heading')).toHaveTextContent('By picture· photos that show “beach”');
    const words = screen.getByRole('group', { name: 'By name, place or date' });
    expect(within(words).getByRole('option')).toHaveTextContent('beach-day');
    // Found, not written: no AI mark.
    expect(screen.queryByText('AI')).toBeNull();
    expect(lastRequest()).toMatchObject({ workspace: 'w', q: 'beach', filter: 'all', pic: 'only' });
    expect(screen.getByRole('tab', { name: /Photos/ })).toHaveTextContent('Photos2');
  });

  it('offers Photos’ filters as pressed pills, and Alt+<n> presses them from the field', async () => {
    openPhotos();
    const filters = screen.getByRole('group', { name: 'Photo filters' });
    expect(within(filters).getAllByRole('button').map((b) => b.textContent)).toEqual(['By picture', 'Favorites', 'Videos', 'Screenshots', 'Places', 'No location']);
    expect(within(filters).getByRole('button', { name: 'By picture' })).toHaveAttribute('aria-pressed', 'true');
    // A filter alone lists the newest photos it keeps.
    fireEvent.click(within(filters).getByRole('button', { name: 'Favorites' }));
    await waitFor(() => expect(lastRequest()).toMatchObject({ filter: 'favorites' }));
    expect(lastRequest()).not.toHaveProperty('q');
    expect(within(filters).getByRole('button', { name: 'Favorites' })).toHaveAttribute('aria-pressed', 'true');
    // Alt+3 is Videos (By picture is Alt+1), one choice at a time, as in Photos.
    expect(within(filters).getByRole('button', { name: 'Videos' })).toHaveAttribute('aria-keyshortcuts', 'Alt+3');
    fireEvent.keyDown(field(), { key: '3', code: 'Digit3', altKey: true });
    expect(within(filters).getByRole('button', { name: 'Videos' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(filters).getByRole('button', { name: 'Favorites' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.keyDown(field(), { key: '1', code: 'Digit1', altKey: true });
    expect(within(filters).getByRole('button', { name: 'By picture' })).toHaveAttribute('aria-pressed', 'false');
    expect(field()).toHaveFocus();
  });

  it('with By picture off, asks only for the words', async () => {
    openPhotos();
    fireEvent.click(screen.getByRole('button', { name: 'By picture' }));
    fireEvent.change(field(), { target: { value: 'beach' } });
    await screen.findByRole('group', { name: 'By name, place or date' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.queryByRole('group', { name: /By picture/ })).toBeNull();
    expect(fetchMedia.mock.calls.every(([request]) => (request as { pic?: string }).pic === undefined)).toBe(true);
  });

  it('leads to the same search in Photos', async () => {
    openPhotos();
    fireEvent.click(screen.getByRole('button', { name: 'Videos' }));
    fireEvent.change(field(), { target: { value: 'beach' } });
    fireEvent.click(await screen.findByRole('option', { name: /Show “beach” in Photos/ }));
    expect(nav.router.history.push).toHaveBeenCalledWith('/drive/photos?filter=videos&q=beach');
  });

  it('without Compass has no By picture pill and says what it searches', () => {
    ai.pictures = false;
    openPhotos();
    expect(screen.queryByRole('button', { name: 'By picture' })).toBeNull();
    expect(field()).toHaveAttribute('placeholder', 'Search photos: place, camera, month');
    expect(screen.getByText('Type a place, a camera or a month, or pick a filter.')).toBeInTheDocument();
  });
});

describe('the All list', () => {
  it('says that photos are searched by what they show, and heads the picture matches "By picture"', async () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    expect(field()).toHaveAttribute('placeholder', 'Names, text inside pages and files, and what photos show');
    fireEvent.change(field(), { target: { value: 'a dog' } });
    expect(await screen.findByRole('group', { name: 'By picture: photos that show a dog' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Matched by picture' })).toBeNull();
  });
});
