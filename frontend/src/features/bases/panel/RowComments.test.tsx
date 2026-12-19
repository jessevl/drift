/**
 * @file RowComments.test.tsx
 * @description The record's comment thread: mentions read as names and page links as links, your own comments can be edited and deleted while others' can only be resolved, resolved ones fold away, and "@" offers members to mention before sending.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RowComment } from '@/api/baseConnectedApi';

const api = vi.hoisted(() => ({
  fetchComments: vi.fn(),
  addComment: vi.fn(),
  editComment: vi.fn(),
  deleteComment: vi.fn(),
  subscribeToComments: vi.fn(() => () => undefined),
  fetchCommentCounts: vi.fn(() => Promise.resolve({})),
}));
vi.mock('@/api/baseConnectedApi', () => api);
vi.mock('@/items/ui/PersonAvatar', () => ({ PersonAvatar: () => null }));

const { RowComments } = await import('./RowComments');
const { useAuthStore } = await import('@/stores/authStore');
const { usePeopleStore } = await import('@/stores/peopleStore');

const ana = 'anaanaanaanaana';
const comment = (id: string, author: string, body: string, resolved = ''): RowComment => ({ id, row: 'r1', author, body, mentions: [], resolved, resolvedBy: '', edited: '', created: '2026-11-13 10:00:00.000Z' });

describe('RowComments', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { id: 'meeeeeeeeeeeeee' } as never });
    usePeopleStore.setState({ workspace: 'w', names: { meeeeeeeeeeeeee: 'Me', [ana]: 'Ana' } });
    api.fetchComments.mockResolvedValue([
      comment('c1', 'meeeeeeeeeeeeee', `Over to @[Ana](user:${ana}), see @[Plan](item:pagepagepagepag)`),
      comment('c2', ana, 'On it'),
      comment('c3', ana, 'Old news', '2026-11-13 11:00:00.000Z'),
    ]);
    api.addComment.mockResolvedValue(comment('c4', 'meeeeeeeeeeeeee', 'x'));
  });

  it('shows the thread with mentions, links and the right actions', async () => {
    render(<RowComments baseId="b1" rowId="r1" readOnly={false} />);
    expect(await screen.findByText('@Ana')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Plan' })).toHaveAttribute('href', '/i/pagepagepagepag');
    const items = screen.getAllByTestId('row-comment');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Edit');
    expect(items[1]).not.toHaveTextContent('Edit');
    expect(screen.queryByText('Old news')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '1 resolved' }));
    expect(screen.getByText('Old news')).toBeInTheDocument();
  });

  it('mentions a member with @ and sends the token', async () => {
    render(<RowComments baseId="b1" rowId="r1" readOnly={false} />);
    const box = await screen.findByRole('combobox', { name: 'Add a comment' });
    fireEvent.change(box, { target: { value: 'Ask @an', selectionStart: 7 } });
    fireEvent.mouseDown(await screen.findByRole('option', { name: /Ana/ }));
    await waitFor(() => expect(box).toHaveValue(`Ask @[Ana](user:${ana}) `));
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
    await waitFor(() => expect(api.addComment).toHaveBeenCalledWith('b1', 'r1', `Ask @[Ana](user:${ana}) `));
  });

  it('resolves a comment of someone else', async () => {
    api.editComment.mockResolvedValue(comment('c2', ana, 'On it', 'now'));
    render(<RowComments baseId="b1" rowId="r1" readOnly={false} />);
    await screen.findByText('On it');
    fireEvent.click(screen.getAllByRole('button', { name: 'Resolve' })[1] as HTMLElement);
    await waitFor(() => expect(api.editComment).toHaveBeenCalledWith('b1', 'r1', 'c2', { resolved: true }));
  });
});
