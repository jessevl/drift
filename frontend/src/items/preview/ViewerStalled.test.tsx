/**
 * @file ViewerStalled.test.tsx
 * @description Tests that a file whose content does not load shows the loading line first and then an error state with Download (and Close in Quick Look).
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useQuickLookStore } from '@/stores/quickLookStore';
import { STALL_MS } from '@/lib/useElapsed';
import { ViewerStalled } from './ViewerStalled';

const download = vi.hoisted(() => vi.fn());
vi.mock('../actions/operations', () => ({ downloadItems: download }));

const file = makeItem({ id: 'f', type: 'file', name: 'a.pdf' });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  useQuickLookStore.setState({ open: false, items: [], index: 0 });
});

describe('ViewerStalled', () => {
  it('says Loading… until the wait is over, then offers Download and Close', () => {
    useQuickLookStore.getState().openFor([file], 'f');
    render(<ViewerStalled item={file} mode="full" />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(STALL_MS + 10));
    expect(screen.getByRole('alert')).toHaveTextContent('didn’t load');
    expect(screen.queryByText('Loading…')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(download).toHaveBeenCalledWith([file]);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(useQuickLookStore.getState().open).toBe(false);
  });

  it('has no Close in the compact viewer of the side panel', () => {
    render(<ViewerStalled item={file} mode="compact" />);
    act(() => void vi.advanceTimersByTime(STALL_MS + 10));
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });
});
