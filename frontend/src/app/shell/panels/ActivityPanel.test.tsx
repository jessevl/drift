/**
 * @file ActivityPanel.test.tsx
 * @description The activity feed filtered to one person ("Sam · Everyone"): only that person's lines show, and "Everyone" leaves the filter.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const entry = (id: string, actor: string, actorName: string) => ({ id, actor, actorName, action: 'task_completed', created: '2026-12-10T10:00:00.000Z', data: { title: 'Milk' } });
vi.mock('@/api/homeApi', () => ({
  fetchItemActivity: vi.fn(async () => ({ items: [entry('a', 'me', 'Demo'), entry('b', 'sam', 'Sam'), entry('c', 'sam', 'Sam')], nextCursor: null })),
}));
vi.mock('@/items/activityText', () => ({ describeActivity: () => 'completed a task' }));
vi.mock('./useSubjectItem', () => ({ useSubjectItem: () => makeItem({ id: 'l1', type: 'tasks', name: 'Groceries.dtasks' }) }));

const { ActivityPanel } = await import('./ActivityPanel');

beforeEach(() => vi.clearAllMocks());

describe('ActivityPanel with a person', () => {
  it('shows only that person and goes back to everyone', async () => {
    const onPerson = vi.fn();
    render(<ActivityPanel embedded limit={50} person={{ id: 'sam', name: 'Sam' }} onPerson={onPerson} />);
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2));
    expect(screen.queryByText('You')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Everyone' }));
    expect(onPerson).toHaveBeenCalledWith(null);
  });

  it('shows every line without a person', async () => {
    render(<ActivityPanel embedded limit={50} />);
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(3));
    expect(screen.queryByRole('button', { name: 'Everyone' })).toBeNull();
  });
});
