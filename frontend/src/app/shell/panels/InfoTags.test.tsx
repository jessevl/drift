/**
 * @file InfoTags.test.tsx
 * @description Tests the Info panel's tag field: recent tags before typing, matches with their use count and Create last while typing, the keyboard, and the floating Info card (Quick Look) that leaves out the preview, the actions and activity.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const ops = vi.hoisted(() => ({ addTag: vi.fn(), removeTag: vi.fn(), downloadItems: vi.fn() }));
vi.mock('@/items/actions/operations', () => ops);
vi.mock('@tanstack/react-router', () => ({ useLocation: () => ({ pathname: '/drive' }), useRouter: () => ({ history: { push: vi.fn() } }) }));
vi.mock('@/api/homeApi', () => ({ fetchBacklinks: vi.fn(async () => []), fetchItemActivity: vi.fn(async () => ({ items: [], nextCursor: null })) }));
vi.mock('@/api/versionsApi', () => ({ listVersions: vi.fn(async () => []) }));

const { InfoTags } = await import('./InfoTags');
const { InfoCard } = await import('./InfoPanel');
const { useItemsStore } = await import('@/stores/itemsStore');

const item = makeItem({ id: 'a', name: 'Raised beds.jpg', type: 'file', mime: 'image/jpeg', tags: ['summer'] });

beforeEach(() => {
  ops.addTag.mockReset();
  useItemsStore.getState().applyBulkLoad([
    item,
    makeItem({ id: 'b', tags: ['garden', 'travel'] }),
    makeItem({ id: 'c', tags: ['garden', 'garage'] }),
    makeItem({ id: 'd', tags: ['vegetable garden'] }),
  ]);
});

describe('InfoTags', () => {
  it('offers the recent tags as dashed chips before typing, one click to add', () => {
    render(<InfoTags item={item} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add tag garden' }));
    expect(ops.addTag).toHaveBeenCalledWith([item], 'garden');
  });

  it('lists matches with their use count and Create last, and adds the highlighted one with Enter', () => {
    render(<InfoTags item={item} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    const field = screen.getByRole('combobox', { name: 'New tag' });
    fireEvent.change(field, { target: { value: 'gar' } });
    const options = screen.getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(['garden2', 'garage1', 'vegetable garden1', 'Create “gar”']);
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(ops.addTag).toHaveBeenCalledTimes(1);
    expect(ops.addTag).toHaveBeenCalledWith([item], 'garage');
  });

  it('creates the typed tag when nothing is highlighted and nothing matches', () => {
    render(<InfoTags item={item} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    const field = screen.getByRole('combobox', { name: 'New tag' });
    fireEvent.change(field, { target: { value: 'brand new' } });
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Create “brand new”']);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(ops.addTag).toHaveBeenCalledWith([item], 'brand new');
  });

  it('closes on Escape without adding', () => {
    render(<InfoTags item={item} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    const field = screen.getByRole('combobox', { name: 'New tag' });
    fireEvent.change(field, { target: { value: 'oops' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(ops.addTag).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Add tag' })).toBeInTheDocument();
  });
});

describe('InfoCard floating', () => {
  it('keeps the properties, tags and versions and leaves out the preview, the actions and activity (Quick Look has them)', async () => {
    render(<InfoCard item={item} floating />);
    expect(screen.getByTestId('quicklook-info')).toBeInTheDocument();
    expect(screen.getByTestId('prop-created')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add tag' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
    expect(await screen.findByTestId('prop-versions')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Activity' })).toBeNull();
  });
});
