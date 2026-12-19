/**
 * @file PagesHome.test.tsx
 * @description Tests the Pages home: the Today card with its streak and week strip, the templates as cards that make a page, the recent pages with who edited them, and no heading or search of its own.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useItemsStore } from '@/stores/itemsStore';
import { usePeopleStore } from '@/stores/peopleStore';
import { PagesLanding } from './PagesLanding';

const navigate = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ history: { push: vi.fn() } }),
  useNavigate: () => navigate,
  Link: ({ children, className }: { children: React.ReactNode; className?: string }) => <a href="/x" className={className}>{children}</a>,
}));
vi.mock('@/api/peopleApi', () => ({ fetchPeople: async () => [] }));

const journal = makeItem({ id: 'jf', type: 'folder', name: 'Journal', system: 'journal' });
const entry = (day: string) => makeItem({ id: `d${day}`, type: 'page', name: `${day}.dpage`, parent: 'jf', excerpt: `Notes of ${day}` });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T10:00:00'));
  usePeopleStore.setState({ names: { u: 'Mila' } });
  useItemsStore.getState().applyBulkLoad([
    makeItem({ id: 'pf', type: 'folder', system: 'pages' }),
    journal,
    entry('2026-10-18'),
    entry('2026-10-19'),
    makeItem({ id: 'b', type: 'page', name: 'Budget.dpage', excerpt: 'Running total', lastEditedBy: 'u' }),
    makeItem({ id: 'k', type: 'page', name: 'Kitchen costs.dpage' }),
  ]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('Pages home', () => {
  it('shows the Today card with the streak and the past seven days', () => {
    render(<PagesLanding />);
    const card = screen.getByTestId('journal-card');
    expect(card).toHaveTextContent('Tuesday, 20 October');
    expect(card).toHaveTextContent('No entry yet today');
    expect(card).toHaveTextContent('2-day streak');
    expect(within(card).getAllByRole('listitem')).toHaveLength(7);
    expect(within(card).getByRole('link', { name: 'Write today' })).toBeInTheDocument();
  });

  it('offers every template as a card and makes a page from one', async () => {
    const created = vi.fn().mockResolvedValue(makeItem({ id: 'new', type: 'page' }));
    useItemsStore.setState({ createItem: created });
    render(<PagesLanding />);
    const templates = within(screen.getByRole('list', { name: 'Templates' }));
    expect(templates.getAllByRole('button').map((b) => b.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Blank page'), expect.stringContaining('Reading notes')]));
    fireEvent.click(templates.getByRole('button', { name: /Meeting notes/ }));
    await vi.waitFor(() => expect(created).toHaveBeenCalledWith(expect.objectContaining({ type: 'page', name: 'Meeting notes', parent: 'pf' })));
  });

  it('lists recent pages with their last editor', () => {
    render(<PagesLanding />);
    const recent = within(screen.getByRole('list', { name: 'Recent pages' }));
    expect(recent.getByText('Budget')).toBeInTheDocument();
    expect(recent.getByText('Running total')).toBeInTheDocument();
    expect(recent.getAllByTestId('item-time').some((el) => el.textContent?.includes('Mila'))).toBe(true);
  });

  it('shows four recent cards, quiet tinted headers instead of waves, and the rest behind Show all', () => {
    useItemsStore.setState((state) => ({
      byId: { ...state.byId, e: makeItem({ id: 'e', type: 'page', name: 'Extra one.dpage', excerpt: 'Extra one Body text of it' }), f: makeItem({ id: 'f', type: 'page', name: 'Extra two.dpage' }) },
    }));
    render(<PagesLanding />);
    const recent = within(screen.getByRole('list', { name: 'Recent pages' }));
    expect(recent.getAllByRole('listitem')).toHaveLength(4);
    expect(recent.queryByTestId('recent-cover')).toBeNull();
    expect(recent.getAllByTestId('recent-header')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: /Show all 6/ }));
    expect(within(screen.getByRole('list', { name: 'Recent pages' })).getAllByRole('listitem')).toHaveLength(6);
    expect(screen.getByRole('button', { name: 'Show fewer' })).toBeInTheDocument();
  });

  it('leaves the title out of the excerpt', () => {
    useItemsStore.setState((state) => ({ byId: { ...state.byId, e: makeItem({ id: 'e', type: 'page', name: 'Extra one.dpage', excerpt: 'Extra one Body text of it' }) } }));
    render(<PagesLanding />);
    expect(screen.getByText('Body text of it')).toBeInTheDocument();
  });

  it('has no heading or search field of its own: the bar names the section', () => {
    render(<PagesLanding />);
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getByTestId('journal-card')).toBeInTheDocument();
  });
});
