/**
 * @file SmartOverview.test.tsx
 * @description The smart folders overview: the person's folders as link cards with chips, count and placement, the built-ins below, and the create button opening the gallery.
 */
import { render, screen, within } from '@testing-library/react';
import type { AnchorHTMLAttributes } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySmartDoc } from '@/items/smartDoc';
import { makeItem } from '@/test-utils/items';

vi.mock('@/stores/useSmartCounts', () => ({ useSmartCounts: vi.fn() }));
vi.mock('@/sync/adapter', () => ({ offlineUpdateItem: vi.fn() }));
vi.mock('@/sync/engine', () => ({ syncEngine: { subscribe: () => () => undefined, ensureDoc: async () => ({ item: null, doc: null }) } }));
vi.mock('@frameer/shell/AppLink', () => ({ AppLink: (props: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a {...props} /> }));

const { SmartOverview } = await import('./SmartOverview');
const { useItemsStore } = await import('@/stores/itemsStore');
const { useSmartDocStore } = await import('@/stores/smartDocStore');
const { useSmartCountsStore } = await import('@/stores/smartCountsStore');
const { useSmartPrefsStore } = await import('@/stores/smartPrefsStore');
const { useSmartGalleryStore } = await import('@/stores/smartGalleryStore');

beforeEach(() => {
  useItemsStore.getState().applyBulkLoad([makeItem({ id: 's1', type: 'smart', name: 'Taxes.dsmart' })]);
  const doc = { ...emptySmartDoc(), show: ['file' as const], root: { op: 'all' as const, rules: [{ field: 'tag', op: 'has_any', value: ['invoice'] }] }, placement: { ...emptySmartDoc().placement, rail: true } };
  useSmartDocStore.setState({ docs: { s1: doc }, ensure: async () => undefined } as never);
  useSmartCountsStore.setState({ counts: { s1: { total: 4, capped: false } } });
  useSmartPrefsStore.setState({ overrides: {}, hiddenBuiltins: {} });
  useSmartGalleryStore.setState({ open: false, scopeFolder: null });
});

describe('SmartOverview', () => {
  it('shows a stored folder as a link card with its chips, count and placement', () => {
    render(<SmartOverview />);
    const card = screen.getByTestId('smart-overview-card');
    expect(card).toHaveAttribute('href', '/i/s1');
    expect(within(card).getByText('Tagged invoice')).toBeInTheDocument();
    expect(within(card).getByTestId('smart-overview-count')).toHaveTextContent('4 items');
    expect(within(card).getByTestId('smart-overview-places')).toHaveTextContent('Rail');
  });

  it('lists the built-ins as links to their own routes', () => {
    render(<SmartOverview />);
    const builtin = screen.getAllByTestId('smart-overview-builtin')[0];
    expect(builtin?.getAttribute('href')).toMatch(/^\/smart\//);
  });

  it('opens the gallery from the dashed tile', () => {
    render(<SmartOverview />);
    screen.getByRole('button', { name: /New smart folder/ }).click();
    expect(useSmartGalleryStore.getState().open).toBe(true);
  });
});
