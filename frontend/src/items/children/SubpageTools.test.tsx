/**
 * @file SubpageTools.test.tsx
 * @description Tests the subpage tools of a page folder: the header row with search, Sort, Group, Filter and the hide-in-sidebar button, each sort and grouping, the search over names and tags, and what is saved to the folder's view settings.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { resolveViewSettings } from '@/items/viewSettings';
import type { Item, ViewSettings } from '@/items/types';
import { useDriveStore } from '@/stores/driveStore';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useSelectionStore } from '@/stores/selectionStore';
import { ChildrenView } from './ChildrenView';
import { groupSubpages, matchesSearch, recencyBucket } from './subpageTools';

vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push: vi.fn() } }) }));
vi.mock('@/app/shell/useCreate', () => ({ useCreate: () => ({ run: vi.fn(), runMain: vi.fn(), view: 'drive' }) }));
vi.mock('@/api/peopleApi', () => ({ fetchPeople: async () => [] }));

beforeAll(() => {
  for (const [name, value] of [['offsetHeight', 600], ['offsetWidth', 1000], ['clientWidth', 1000]] as const) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value });
  }
});
afterAll(() => {
  for (const name of ['offsetHeight', 'offsetWidth', 'clientWidth']) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
});

const NOW = Date.parse('2026-12-09T12:00:00Z');
const hoursAgo = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const daysAgo = (days: number) => hoursAgo(days * 24);

const folder = makeItem({ id: 'pf', type: 'folder', name: 'Handbook', index: 'idx' });
const subpages: Item[] = [
  makeItem({ id: 'idx', type: 'page', name: 'Handbook.dpage', parent: 'pf' }),
  makeItem({ id: 'a', type: 'page', name: 'Cherry.dpage', parent: 'pf', order: 1, tags: ['fruit'], created: daysAgo(40), updated: hoursAgo(1), lastEditedBy: 'u1' }),
  makeItem({ id: 'b', type: 'page', name: 'Apple.dpage', parent: 'pf', order: 2, tags: ['fruit', 'red'], created: daysAgo(30), updated: daysAgo(3), lastEditedBy: 'u2' }),
  makeItem({ id: 'c', type: 'page', name: 'Bread.dpage', parent: 'pf', order: 3, tags: ['bakery'], created: daysAgo(50), updated: daysAgo(20), lastEditedBy: 'u1' }),
  makeItem({ id: 'd', type: 'page', name: 'Notes.dpage', parent: 'pf', order: 4, tags: [], created: daysAgo(10), updated: daysAgo(90), lastEditedBy: 'u2' }),
];

function show(settings: ViewSettings = {}) {
  useItemsStore.getState().applyBulkLoad([folder, ...subpages]);
  const onChange = vi.fn();
  const utils = render(
    <ChildrenView containerId="pf" viewSettings={resolveViewSettings({ pageFolder: true }, settings)} onViewSettingsChange={onChange} source="synced" indexSlot={<div>body</div>} />,
  );
  return { ...utils, onChange };
}
const order = () => screen.queryAllByRole('row').filter((row) => row.hasAttribute('data-item-id')).map((row) => row.dataset.itemId);
const headings = () => screen.queryAllByTestId('subpage-group').map((el) => el.textContent);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  useItemsStore.getState().reset();
  useDriveStore.getState().reset();
  useSelectionStore.getState().clearSelection();
  useItemMenuStore.getState().close();
});

describe('the Subpages header of a page folder', () => {
  it('shows the search, Sort, Group, Filter and hide tools without any filter being on', () => {
    show();
    expect(screen.getByRole('searchbox', { name: 'Search subpages' })).toBeTruthy();
    for (const name of ['Sort: Manual', 'Group: None', 'Filter', 'Hide subpages in sidebar', 'Add subpage']) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.queryByTestId('hidden-pill')).toBeNull();
  });

  it('lists the subpages in the manual order by default', () => {
    show();
    expect(order()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('says "Hidden in sidebar" while the setting is on, and the button offers to show them', () => {
    const { onChange } = show({ hideSubpagesInTree: true });
    expect(screen.getByTestId('hidden-pill').textContent).toBe('Hidden in sidebar');
    fireEvent.click(screen.getByRole('button', { name: 'Show subpages in sidebar' }));
    expect(onChange).toHaveBeenCalledWith({ hideSubpagesInTree: false });
  });

  it('saves the hide setting from the button', () => {
    const { onChange } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Hide subpages in sidebar' }));
    expect(onChange).toHaveBeenCalledWith({ hideSubpagesInTree: true });
  });
});

describe('sort', () => {
  it.each([
    [{ by: 'name', dir: 'asc' }, ['b', 'c', 'a', 'd']],
    [{ by: 'name', dir: 'desc' }, ['d', 'a', 'c', 'b']],
    [{ by: 'updated', dir: 'desc' }, ['a', 'b', 'c', 'd']],
    [{ by: 'updated', dir: 'asc' }, ['d', 'c', 'b', 'a']],
    [{ by: 'created', dir: 'desc' }, ['d', 'b', 'a', 'c']],
    [{ by: 'order', dir: 'asc' }, ['a', 'b', 'c', 'd']],
  ] as const)('lists by %j', (sort, expected) => {
    show({ sort });
    expect(order()).toEqual(expected);
  });

  it('offers Manual, Name, Last edited and Created, and saves the pick with its starting direction', () => {
    const { onChange } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Sort: Manual' }));
    const menu = screen.getByRole('menu');
    for (const label of ['Manual', 'Name', 'Last edited', 'Created']) expect(within(menu).getByText(label)).toBeTruthy();
    fireEvent.click(within(menu).getByText('Last edited'));
    expect(onChange).toHaveBeenCalledWith({ sort: { by: 'updated', dir: 'desc' } });
  });
});

describe('group', () => {
  it('shows no headings by default', () => {
    show();
    expect(headings()).toEqual([]);
  });

  it('groups by tag, alphabetically, with the untagged last and a count on each', () => {
    show({ groupBy: 'tag' });
    expect(headings()).toEqual(['bakery1', 'fruit2', 'Untagged1']);
    expect(order()).toEqual(['c', 'a', 'b', 'd']);
  });

  it('groups by last edited in recency order', () => {
    show({ groupBy: 'edited' });
    expect(headings()).toEqual(['Today1', 'This week1', 'This month1', 'Earlier1']);
  });

  it('groups by who edited', () => {
    show({ groupBy: 'editor' });
    expect(headings()).toEqual(['Someone2', 'Someone2']);
  });

  it('saves the group from the Group pill', () => {
    const { onChange } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Group: None' }));
    fireEvent.click(within(screen.getByRole('menu')).getByText('Tag'));
    expect(onChange).toHaveBeenCalledWith({ groupBy: 'tag' });
  });
});

describe('search', () => {
  it('filters by name and by tag as you type, and Escape clears it', () => {
    show();
    const box = screen.getByRole('searchbox', { name: 'Search subpages' });
    fireEvent.change(box, { target: { value: 'ap' } });
    expect(order()).toEqual(['b']);
    fireEvent.change(box, { target: { value: 'bakery' } });
    expect(order()).toEqual(['c']);
    fireEvent.keyDown(box, { key: 'Escape' });
    expect((box as HTMLInputElement).value).toBe('');
    expect(order()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('shows the filtered empty state with Clear filters when nothing matches, and clearing brings the list back', () => {
    show();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
    expect(order()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /Clear filters/ }));
    expect(order()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('never saves the search text', () => {
    const { onChange } = show();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ap' } });
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('the pure parts', () => {
  it('matches every word against the name and the tags, not the extension', () => {
    const page = makeItem({ id: 'bp', type: 'page', name: 'Budget plan.dpage', tags: ['finance'] });
    expect(matchesSearch(page, 'budget fin')).toBe(true);
    expect(matchesSearch(page, 'dpage')).toBe(false);
    expect(matchesSearch(page, '  ')).toBe(true);
  });

  it('puts a time in a recency bucket', () => {
    expect(recencyBucket(hoursAgo(1), NOW).label).toBe('Today');
    expect(recencyBucket(daysAgo(3), NOW).label).toBe('This week');
    expect(recencyBucket(daysAgo(20), NOW).label).toBe('This month');
    expect(recencyBucket(daysAgo(90), NOW).label).toBe('Earlier');
  });

  it('puts a page with several tags under its first and none for "none"', () => {
    expect(groupSubpages(subpages, 'none', NOW, () => 'x')).toEqual([]);
    expect(groupSubpages(subpages, 'tag', NOW, () => 'x').find((g) => g.label === 'fruit')?.items.map((i) => i.id)).toEqual(['a', 'b']);
  });
});
