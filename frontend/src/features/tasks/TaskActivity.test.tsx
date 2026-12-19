/**
 * @file TaskActivity.test.tsx
 * @description Tests the task panel's activity section: it asks the server for this task's rows only, shows who and when, "Show older" for the next page, and the empty and failed states.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as homeApi from '@/api/homeApi';
import type { ActivityEntry } from '@/api/homeApi';
import type { SyncEvent } from '@/sync/engine';
import { TaskActivity } from './TaskActivity';

const listeners = new Set<(event: SyncEvent) => void>();
vi.mock('@/sync/engine', () => ({
  syncEngine: {
    subscribe: (listener: (event: SyncEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  },
}));

// A plain function behind the mock: a rejected promise returned by a `vi.fn` is reported by Vitest as a failure of the test, whoever handles it.
let feed: (id: string, cursor?: string) => Promise<homeApi.ActivityPage> = () => Promise.resolve({ items: [], nextCursor: null });
const calls: Array<[string, string | undefined, string | undefined]> = [];
vi.mock('@/api/homeApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/homeApi')>()),
  fetchItemActivity: (id: string, cursor?: string, task?: string) => {
    calls.push([id, cursor, task]);
    return feed(id, cursor);
  },
}));
const serve = (...pages: Array<homeApi.ActivityPage | Error>) => {
  let index = 0;
  feed = () => {
    const page = pages[Math.min(index++, pages.length - 1)];
    return page instanceof Error ? Promise.reject(page) : Promise.resolve(page ?? { items: [], nextCursor: null });
  };
};

const row = (id: string, task: string, action: ActivityEntry['action'], to = ''): ActivityEntry => ({
  id,
  item: 'list',
  actor: 'u1',
  actorName: 'Mila',
  action,
  data: { task, title: task === 't1' ? 'Call plumber' : 'Other', count: 1, to },
  created: new Date().toISOString(),
});

beforeEach(() => {
  calls.length = 0;
});

describe('TaskActivity', () => {
  it('reads the feed again when one of the task\u2019s own writes reaches the server, so a priority change shows at once', async () => {
    serve({ items: [row('a', 't1', 'task_priority', 'Medium')], nextCursor: null }, { items: [row('a', 't1', 'task_priority', 'Low')], nextCursor: null });
    render(<TaskActivity taskId="t1" list="list" version="v1" />);
    expect(await screen.findByText(/priority of “Call plumber” to medium/)).toBeInTheDocument();
    listeners.forEach((l) => l({ type: 'op-synced', data: { recordId: 'other' } }));
    listeners.forEach((l) => l({ type: 'op-synced', data: { recordId: 't1' } }));
    expect(await screen.findByText(/priority of “Call plumber” to low/)).toBeInTheDocument();
    expect(calls).toHaveLength(2);
  });

  it('lists what happened to this task, with who and when', async () => {
    serve({ items: [row('a', 't1', 'task_due', '2026-10-19 10:00')], nextCursor: null });
    render(<TaskActivity taskId="t1" list="list" version="v1" />);
    expect(await screen.findByText(/set “Call plumber” due Mon 19 Oct, 10:00/)).toBeInTheDocument();
    expect(calls[0]).toEqual(['list', undefined, 't1']);
    expect(screen.getByText('Mila')).toBeInTheDocument();
  });

  it('says nothing happened yet when the server has no row for the task', async () => {
    serve({ items: [], nextCursor: null });
    render(<TaskActivity taskId="t1" list="list" version="v1" />);
    expect(await screen.findByText('Nothing has happened to this task yet.')).toBeInTheDocument();
  });

  it('loads the next page on request', async () => {
    serve({ items: [row('b', 't1', 'task_due', '2026-10-19')], nextCursor: 'c1' }, { items: [row('a', 't1', 'task_created')], nextCursor: null });
    render(<TaskActivity taskId="t1" list="list" version="v1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Show older' }));
    expect(await screen.findByText(/added the task “Call plumber”/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull());
    expect(calls.at(-1)).toEqual(['list', 'c1', 't1']);
  });

  it('reports a failure', async () => {
    serve(new Error('offline'));
    render(<TaskActivity taskId="t1" list="list" version="v1" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the activity.');
  });
});
