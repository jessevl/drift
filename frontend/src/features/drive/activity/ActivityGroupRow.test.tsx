/**
 * @file ActivityGroupRow.test.tsx
 * @description Tests one burst row of the Activity view: the sentence with "You", thumbnails, the Undo link that trashes added items or restores deleted ones, and the row reading "Undone" afterwards.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActivityEntry } from '@/api/homeApi';
import { groupActivity } from '@/stores/selectors/activityGroups';

const trashItem = vi.fn();
const restoreItem = vi.fn();
vi.mock('@/api/itemsApi', () => ({ trashItem: (...a: unknown[]) => trashItem(...a), restoreItem: (...a: unknown[]) => restoreItem(...a), fetchItemsByIds: () => Promise.resolve([]) }));
vi.mock('@frameer/shell/AppLink', () => ({ AppLink: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/components')>()), toastError: vi.fn(), toastSuccess: vi.fn() }));

const { ActivityGroupRow } = await import('./ActivityGroupRow');
const { useAuthStore } = await import('@/stores/authStore');

const entry = (id: string, action: ActivityEntry['action'], minutesAgo: number, count = 1): ActivityEntry => ({
  id,
  item: `item-${id}`,
  actor: 'me',
  actorName: 'Jelle',
  action,
  created: new Date(Date.now() - minutesAgo * 60_000).toISOString().replace('T', ' '),
  data: { name: `${id}.dpage`, type: 'page', parent: 'f', count, names: [`${id}.dpage`] },
});

beforeEach(() => {
  vi.clearAllMocks();
  trashItem.mockResolvedValue(undefined);
  restoreItem.mockResolvedValue({});
  useAuthStore.setState({ user: { id: 'me' } as never });
});

describe('ActivityGroupRow', () => {
  it('says "You added 3 pages", shows a thumbnail per page and undoes the add by trashing them', async () => {
    const [group] = groupActivity([entry('a', 'created', 0), entry('b', 'created', 1), entry('c', 'created', 2)]);
    render(<ActivityGroupRow group={group as NonNullable<typeof group>} />);
    expect(screen.getByTestId('activity-row')).toHaveTextContent('You added 3 pages');
    expect(screen.getAllByTestId('activity-thumb')).toHaveLength(3);
    // A thumbnail's tooltip names the page without its native extension.
    expect(screen.getAllByTestId('activity-thumb').map((thumb) => thumb.getAttribute('title')).sort()).toEqual(['a', 'b', 'c']);

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(trashItem).toHaveBeenCalledTimes(3));
    expect(trashItem).toHaveBeenCalledWith('item-a');
    expect(await screen.findByText('Undone')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('restores deleted items on Undo', async () => {
    const [group] = groupActivity([entry('d', 'deleted', 0)]);
    render(<ActivityGroupRow group={group as NonNullable<typeof group>} />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(restoreItem).toHaveBeenCalledWith('item-d'));
  });

  it('keeps Undo when it fails, and offers none for a combined row', async () => {
    trashItem.mockRejectedValue(new Error('no'));
    const [single] = groupActivity([entry('e', 'created', 0)]);
    const { unmount } = render(<ActivityGroupRow group={single as NonNullable<typeof single>} />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).not.toBeDisabled());
    expect(screen.queryByText('Undone')).toBeNull();
    unmount();

    const [combined] = groupActivity([entry('f', 'created', 0, 14)]);
    render(<ActivityGroupRow group={combined as NonNullable<typeof combined>} />);
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(screen.getByTestId('activity-row')).toHaveTextContent('You added 14 pages');
  });
});
