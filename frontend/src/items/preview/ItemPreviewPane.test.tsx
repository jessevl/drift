/**
 * @file ItemPreviewPane.test.tsx
 * @description Tests the preview pane: path names from ancestors, a known item shown at once, a partial hit completed by a fetch, and an empty pane for nothing.
 * Used by: Vitest.
 */
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const fetchItemsByIds = vi.fn();
vi.mock('@/api/itemsApi', () => ({ fetchItemsByIds: (...args: unknown[]) => fetchItemsByIds(...args) }));

const { ItemPreviewPane } = await import('./ItemPreviewPane');
const { useItemsStore } = await import('@/stores/itemsStore');
const { usePeopleStore } = await import('@/stores/peopleStore');

beforeEach(() => {
  vi.clearAllMocks();
  useItemsStore.getState().applyBulkLoad([makeItem({ id: 'kitchen', type: 'folder', name: 'Kitchen', path: '/' })]);
  usePeopleStore.setState({ names: { u1: 'Mila' } });
});

describe('ItemPreviewPane', () => {
  it('shows a known item at once: name, path and who edited it', () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'kitchen', type: 'folder', name: 'Kitchen', path: '/' }), makeItem({ id: 'p', name: 'Budget.dpage', path: '/kitchen/', updatedBy: 'u1', updated: new Date().toISOString(), excerpt: 'Costs' })]);
    render(<ItemPreviewPane id="p" />);
    expect(screen.getByText('Budget')).toBeInTheDocument();
    expect(screen.getByTestId('item-preview-meta')).toHaveTextContent('Drive / Kitchen · edited Mila · just now');
    expect(screen.getByText('Costs')).toBeInTheDocument();
    expect(fetchItemsByIds).not.toHaveBeenCalled();
  });

  it('fetches the full item for a partial search hit', async () => {
    vi.useFakeTimers();
    fetchItemsByIds.mockResolvedValue([makeItem({ id: 'far', name: 'Scan.dpage', path: '/kitchen/', updatedBy: 'u1', updated: new Date().toISOString() })]);
    render(<ItemPreviewPane id="far" fallback={{ name: 'Scan.dpage', type: 'page', icon: '', color: '', path: '' }} />);
    expect(screen.queryByTestId('item-preview-meta')).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
    expect(fetchItemsByIds).toHaveBeenCalledWith(['far']);
    expect(screen.getByTestId('item-preview-meta')).toHaveTextContent('edited Mila · just now');
    vi.useRealTimers();
  });

  it('is empty when there is nothing to preview', () => {
    render(<ItemPreviewPane id={null} />);
    expect(screen.getByTestId('item-preview-pane')).toBeEmptyDOMElement();
  });
});
