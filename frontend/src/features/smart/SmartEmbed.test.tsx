/**
 * @file SmartEmbed.test.tsx
 * @description The smart folder embed: offline it answers from the synced items with an "offline, from this device" note, and keeps the server's last answer for rules the device cannot evaluate; shows "live · N", the first eight matches and "N more", a task list file is a row like any item, a trashed folder says so, and nothing is asked of the server for it.
 */
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { emptySmartDoc } from '@/items/smartDoc';

const results = vi.hoisted(() => ({ value: { rows: [] as unknown[], total: 0 as number | null, capped: false, loading: false, offlineAsOf: null as Date | null } }));
const asked = vi.fn();
vi.mock('@/items/smart/useSmartResults', () => ({
  useSmartResults: (question: unknown) => {
    asked(question);
    return { ...results.value, plan: 'indexed', partial: false, error: null, hasMore: false, loadMore: vi.fn(), reload: vi.fn() };
  },
}));
vi.mock('@/sync/adapter', () => ({ offlineUpdateItem: vi.fn() }));
vi.mock('@/sync/engine', () => ({ syncEngine: { subscribe: () => () => undefined, ensureDoc: async () => ({ item: null, doc: null }) } }));
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push: vi.fn() } }), Link: 'a' }));
vi.mock('@frameer/shell/AppLink', () => ({ AppLink: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

const { SmartEmbed } = await import('./SmartEmbed');
const { useItemsStore } = await import('@/stores/itemsStore');
const { useSmartDocStore } = await import('@/stores/smartDocStore');

const row = (n: number) => ({ kind: 'item', why: 'tagged home', item: makeItem({ id: `l${n}`, type: 'tasks', name: `List ${n}.dtasks` }) });

beforeEach(() => {
  vi.clearAllMocks();
  useItemsStore.getState().applyBulkLoad([makeItem({ id: 's1', type: 'smart', name: 'Needs me.dsmart' })]);
  useSmartDocStore.setState({ docs: { s1: emptySmartDoc() }, ensure: async () => undefined } as never);
});

describe('SmartEmbed', () => {
  it('shows the count, the first eight matches and how many more', () => {
    results.value = { rows: Array.from({ length: 10 }, (_, i) => row(i)), total: 10, capped: false, loading: false, offlineAsOf: null };
    render(<SmartEmbed itemId="s1" />);
    expect(screen.getByText('live · 10')).toBeInTheDocument();
    expect(screen.getAllByTestId('smart-embed-row')).toHaveLength(8);
    expect(screen.getByText('2 more')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/i/s1');
  });

  it('shows a task list file as a row that opens it, with why it matches', () => {
    results.value = { rows: [row(1)], total: 1, capped: false, loading: false, offlineAsOf: null };
    render(<SmartEmbed itemId="s1" />);
    expect(screen.getByRole('button', { name: /List 1/ })).toBeInTheDocument();
    expect(screen.getByText('tagged home')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('says a trashed smart folder is in the Trash and asks nothing', () => {
    useItemsStore.setState({ byId: { s1: makeItem({ id: 's1', type: 'smart', name: 'Needs me.dsmart', deleted: '2026-10-01 10:00:00.000Z' }) } });
    results.value = { rows: [], total: null, capped: false, loading: false, offlineAsOf: null };
    render(<SmartEmbed itemId="s1" />);
    expect(screen.getByText('This smart folder is in the Trash.')).toBeInTheDocument();
    expect(asked).toHaveBeenLastCalledWith(null);
  });

  describe('offline', () => {
    afterEach(() => vi.restoreAllMocks());

    it('answers from the synced items and says so', () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      useItemsStore.getState().applyBulkLoad([
        makeItem({ id: 's1', type: 'smart', name: 'Needs me.dsmart' }),
        ...Array.from({ length: 10 }, (_, i) => makeItem({ id: `p${i}`, type: 'page', name: `Page ${i}.dpage` })),
      ]);
      useSmartDocStore.setState({ docs: { s1: { ...emptySmartDoc(), show: ['page'] } } } as never);
      results.value = { rows: [], total: 0, capped: false, loading: false, offlineAsOf: null };
      render(<SmartEmbed itemId="s1" />);
      expect(screen.getByText('offline, from this device')).toBeInTheDocument();
      expect(screen.getByText('live · 10')).toBeInTheDocument();
      expect(screen.getAllByTestId('smart-embed-row')).toHaveLength(8);
    });

    it('keeps the server\'s last answer for rules the device cannot evaluate', () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      useSmartDocStore.setState({ docs: { s1: { ...emptySmartDoc(), show: ['file'] } } } as never);
      results.value = { rows: [row(1)], total: 1, capped: false, loading: false, offlineAsOf: new Date('2026-10-20T10:00:00Z') };
      render(<SmartEmbed itemId="s1" />);
      expect(screen.getByTestId('smart-embed-offline')).toHaveTextContent(/^offline, as of /);
      expect(screen.queryByText('offline, from this device')).toBeNull();
      expect(screen.getAllByTestId('smart-embed-row')).toHaveLength(1);
    });

    it('shows no note while online', () => {
      useSmartDocStore.setState({ docs: { s1: { ...emptySmartDoc(), show: ['page'] } } } as never);
      results.value = { rows: [row(1)], total: 1, capped: false, loading: false, offlineAsOf: null };
      render(<SmartEmbed itemId="s1" />);
      expect(screen.queryByTestId('smart-embed-offline')).toBeNull();
      expect(screen.getByText('live · 1')).toBeInTheDocument();
    });
  });
});
