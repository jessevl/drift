/**
 * @file InfoCard.test.tsx
 * @description Tests the one Info card the side panel and Quick Look share: the same sections in the same order on both surfaces (Photo, Albums, Details, then Versions; Activity only in the side panel), the Photo section's taken time, place with its Map link and camera rows, rows without a value left out, neutral (not coral) property icons, and the pure facts behind it (taken label, the map of the day, dimensions).
 * Used by: Vitest.
 */
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

vi.mock('@/items/actions/operations', () => ({ addTag: vi.fn(), removeTag: vi.fn(), downloadItems: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push: vi.fn() } }), useLocation: () => ({ pathname: '/drive' }) }));
vi.mock('@/api/homeApi', () => ({ fetchBacklinks: vi.fn(async () => []), fetchItemActivity: vi.fn(async () => ({ items: [], nextCursor: null })) }));
vi.mock('@/api/versionsApi', () => ({ listVersions: vi.fn(async () => []) }));
vi.mock('@/api/albumsApi', () => ({ fetchAlbumsForItem: vi.fn(async () => [makeItem({ id: 'al', type: 'album', name: 'Lisbon trip.dalbum' })]) }));
vi.mock('@/api/placesApi', () => ({ fetchPhotoPlace: vi.fn(async () => ({ label: 'Sintra, Portugal', info: 'Sintra · Lisbon · Portugal' })) }));

const { InfoCard } = await import('./InfoPanel');
const { dimensionsLabel, mapHrefOfDay, takenLabel } = await import('./infoFacts');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');

const photo = makeItem({
  id: 'p',
  name: 'IMG_4001.jpg',
  type: 'file',
  mime: 'image/jpeg',
  size: 2_400_000,
  takenAt: '2026-10-12 16:10:00.000Z',
  takenLocal: '2026-10-12 17:10:00',
  meta: { width: 4000, height: 3000, exif: { camera: 'FUJIFILM X-T5', lens: 'XF23mmF1.4', iso: 200, aperture: 2.8, shutter: '1/500', focalLength: 23 } },
});
const page = makeItem({ id: 'g', name: 'Plan.dpage', type: 'page' });

const kickers = (root: HTMLElement) => within(root).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);

beforeEach(() => {
  useWorkspaceStore.setState({ currentWorkspaceId: 'w1' });
});

describe('InfoCard', () => {
  it('has the same sections in the same order in the side panel and in Quick Look', async () => {
    const { unmount } = render(<InfoCard item={photo} />);
    await screen.findByTestId('prop-place');
    await screen.findByText('Lisbon trip');
    const panel = kickers(screen.getByTestId('info-card'));
    unmount();
    render(<InfoCard item={photo} floating />);
    await screen.findByTestId('prop-place');
    await screen.findByText('Lisbon trip');
    const quickLook = kickers(screen.getByTestId('quicklook-info'));
    expect(panel.filter((name) => name !== 'Activity' && name !== 'Versions')).toEqual(['Photo', 'Albums', 'Details']);
    expect(quickLook.filter((name) => name !== 'Versions')).toEqual(['Photo', 'Albums', 'Details']);
    expect(panel).toContain('Activity');
    expect(quickLook).not.toContain('Activity');
  });

  it('shows when and where a photo was taken, with a map of that day, and its camera', async () => {
    render(<InfoCard item={photo} floating />);
    expect(screen.getByTestId('prop-taken')).toHaveTextContent('Mon 12 Oct 2026, 17:10');
    const place = await screen.findByTestId('prop-place');
    expect(place).toHaveTextContent('Sintra, Portugal');
    expect(within(place).getByRole('link', { name: 'Show Sintra, Portugal on the map' })).toHaveAttribute('href', '/drive/photos/map?from=2026-10-12&to=2026-10-13');
    expect(screen.getByTestId('prop-camera')).toHaveTextContent('FUJIFILM X-T5');
    expect(screen.getByTestId('prop-exposure')).toHaveTextContent('ISO 200 · ƒ/2.8 · 1/500 s');
    expect(screen.getByTestId('prop-dimensions')).toHaveTextContent('4000 × 3000');
  });

  it('leaves out what an item does not have', () => {
    render(<InfoCard item={page} floating />);
    expect(screen.queryByTestId('info-photo')).toBeNull();
    expect(screen.queryByTestId('prop-dimensions')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Albums' })).toBeNull();
    expect(screen.getByTestId('prop-created')).toBeInTheDocument();
  });

  it('names the parent page without its extension, as a context line does', async () => {
    const { useItemsStore } = await import('@/stores/itemsStore');
    const parent = makeItem({ id: 'pf', name: 'The slow web (essay)', type: 'folder', index: 'ix', nativeCount: 3 });
    useItemsStore.setState({ byId: { pf: parent } });
    render(<InfoCard item={makeItem({ id: 'sub', name: 'Notes.dpage', type: 'page', parent: 'pf' })} />);
    expect(screen.getByTestId('prop-location')).toHaveTextContent('The slow web (essay)');
    expect(screen.getByTestId('prop-location')).not.toHaveTextContent('.dpages');
  });

  it('draws the property icons in the neutral ink, never coral', async () => {
    render(<InfoCard item={photo} />);
    await screen.findByTestId('prop-place');
    const icons = [...screen.getByTestId('info-card').querySelectorAll<SVGElement>('[data-testid^="prop-"] svg')];
    expect(icons.length).toBeGreaterThan(5);
    for (const icon of icons) expect(icon.getAttribute('style') ?? '').not.toContain('--coral');
    expect(screen.getByTestId('prop-taken').querySelector('svg')?.getAttribute('style')).toContain('var(--ink-2)');
  });
});

describe('info facts', () => {
  it('words the capture time from the local time where it was taken', () => {
    expect(takenLabel({ takenAt: '2026-10-12 16:10:00.000Z', takenLocal: '2026-10-12 17:10:00' })).toBe('Mon 12 Oct 2026, 17:10');
    // Without the local time (a drive listing), the clock as written: the wall clock while the offset is unknown.
    expect(takenLabel({ takenAt: '2026-10-12 17:10:00.000Z' })).toBe('Mon 12 Oct 2026, 17:10');
    expect(takenLabel({ takenAt: '' })).toBeNull();
  });

  it('links the map to the day the photo was taken, across a month end', () => {
    expect(mapHrefOfDay({ takenAt: '', takenLocal: '2026-10-31 23:59:00' })).toBe('/drive/photos/map?from=2026-10-31&to=2026-11-01');
    expect(mapHrefOfDay({ takenAt: '' })).toBeNull();
  });

  it('names the pixel size only when both sides are known', () => {
    expect(dimensionsLabel({ width: 4000, height: 3000 })).toBe('4000 × 3000');
    expect(dimensionsLabel({ width: 4000 })).toBeNull();
    expect(dimensionsLabel(null)).toBeNull();
  });
});
