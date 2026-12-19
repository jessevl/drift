/**
 * @file SmartRulesSheet.test.tsx
 * @description The rules sheet of the side panel: it shows the live count of the draft, saves a change after a pause without a Save button, flushes on the back chevron (which closes the sheet), and hands over to the full editor.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySmartDoc, type SmartDoc } from '@/items/smartDoc';
import { makeItem } from '@/test-utils/items';

vi.mock('@/items/smart/useSmartResults', () => ({
  useSmartResults: () => ({ total: 4, capped: false, loading: false, error: null, rows: [], plan: 'indexed', partial: false, hasMore: false, loadMore: vi.fn(), reload: vi.fn(), offlineAsOf: null }),
}));
vi.mock('@/items/smart/RuleBuilder', () => ({
  RuleBuilder: ({ doc, onChange }: { doc: SmartDoc; onChange: (doc: SmartDoc) => void }) => (
    <button type="button" onClick={() => onChange({ ...doc, show: ['page'] })}>
      Show pages
    </button>
  ),
}));
vi.mock('@/sync/adapter', () => ({ offlineUpdateItem: vi.fn(async () => undefined) }));
vi.mock('@/sync/engine', () => ({ syncEngine: { subscribe: () => () => undefined, ensureDoc: async () => ({ item: null, doc: null }) } }));

const { SmartRulesSheet } = await import('./SmartRulesSheet');
const { useSmartDocStore } = await import('@/stores/smartDocStore');
const { useSmartUiStore } = await import('@/stores/smartUiStore');
const { offlineUpdateItem } = await import('@/sync/adapter');

const item = makeItem({ id: 's1', type: 'smart', name: 'Needs me.dsmart' });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  useSmartDocStore.setState({ docs: { s1: emptySmartDoc() } });
  useSmartUiStore.setState({ sheet: { s1: true }, editing: {} });
});
afterEach(() => vi.useRealTimers());

describe('SmartRulesSheet', () => {
  it('shows the live count of the draft and no Save button', () => {
    render(<SmartRulesSheet item={item} />);
    expect(screen.getByRole('status')).toHaveTextContent('4 matches');
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();
  });

  it('saves a change after a pause', () => {
    render(<SmartRulesSheet item={item} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show pages' }));
    expect(offlineUpdateItem).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(offlineUpdateItem).toHaveBeenCalledTimes(1);
    expect(useSmartDocStore.getState().docs.s1?.show).toEqual(['page']);
  });

  it('saves at once on the back chevron and closes the sheet', () => {
    render(<SmartRulesSheet item={item} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show pages' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to Info' }));
    expect(offlineUpdateItem).toHaveBeenCalledTimes(1);
    expect(useSmartUiStore.getState().sheet.s1).toBeUndefined();
  });

  it('opens the full editor from the sheet', () => {
    render(<SmartRulesSheet item={item} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open full editor' }));
    expect(useSmartUiStore.getState().editing.s1).toBe(true);
    expect(useSmartUiStore.getState().sheet.s1).toBeUndefined();
  });

  it('says unreadable rules cannot be edited here', () => {
    useSmartDocStore.setState({ docs: { s1: null } });
    render(<SmartRulesSheet item={item} />);
    expect(screen.getByText(/cannot be read/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open full editor' })).toBeInTheDocument();
  });
});
