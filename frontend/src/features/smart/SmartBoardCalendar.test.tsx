/**
 * @file SmartBoardCalendar.test.tsx
 * @description The Board and Calendar components over items: columns by kind (a task list file is a card that opens), and the calendar shows each match on its day, moves between months and opens an item.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SmartRow } from '@/api/smartApi';
import { makeItem } from '@/test-utils/items';

const open = vi.fn();
vi.mock('@/items/actions/useItemCommands', () => ({ useItemCommands: () => ({ open }) }));
vi.mock('@/sync/adapter', () => ({ offlineUpdateItem: vi.fn() }));
vi.mock('@/sync/engine', () => ({ syncEngine: { subscribe: () => () => undefined } }));
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push: vi.fn() } }) }));

const { SmartBoard } = await import('./SmartBoard');
const { SmartCalendar } = await import('./SmartCalendar');

const today = new Date().toISOString().slice(0, 10);
const listRow = (id: string, updated: string): SmartRow => ({ kind: 'item', why: '', item: makeItem({ id, type: 'tasks', name: `${id}.dtasks`, updated }) });

describe('SmartBoard', () => {
  const props = { hasMore: false, loading: false, onLoadMore: vi.fn(), label: 'Matches' };

  it('groups by kind when the folder has no grouping, and opens a card', () => {
    render(<SmartBoard {...props} groupBy="none" rows={[listRow('chores', '2026-10-01 10:00:00.000Z')]} />);
    expect(screen.getAllByTestId('smart-column').map((c) => c.getAttribute('aria-label'))).toEqual(['Task list']);
    fireEvent.click(screen.getByRole('button', { name: /chores/ }));
    expect(open).toHaveBeenCalled();
  });
});

describe('SmartCalendar', () => {
  it('puts an item on the day it changed and opens it from there', () => {
    const day = `${today.slice(0, 8)}15`;
    render(<SmartCalendar rows={[listRow('chores', `${day} 10:00:00.000Z`)]} sortBy="modified" hasMore={false} loading={false} onLoadMore={vi.fn()} label="Matches" />);
    const cell = screen.getAllByTestId('smart-day').find((c) => c.getAttribute('aria-label') === day);
    expect(cell).toBeDefined();
    if (!cell) return;
    fireEvent.click(within(cell).getByRole('button', { name: 'chores' }));
    expect(open).toHaveBeenCalled();
  });

  it('moves between months and back to today, and keeps loading pages', () => {
    const more = vi.fn();
    render(<SmartCalendar rows={[]} sortBy="modified" hasMore loading={false} onLoadMore={more} label="Matches" />);
    expect(more).toHaveBeenCalled();
    const heading = screen.getByRole('heading', { level: 2 });
    const first = heading.textContent;
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(heading.textContent).not.toBe(first);
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(heading.textContent).toBe(first);
  });
});
