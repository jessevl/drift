/**
 * @file TaskMentions.test.tsx
 * @description Tests "Mentioned in" on a task: nothing while loading or when no document mentions the task, and links to the mentioning items.
 * Used by: Vitest.
 */
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const fetchTaskBacklinks = vi.fn();
vi.mock('@/api/homeApi', () => ({ fetchBacklinks: vi.fn(), fetchTaskBacklinks: (...args: unknown[]) => fetchTaskBacklinks(...args) }));
vi.mock('@frameer/shell/AppLink', () => ({ AppLink: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

const { TaskMentions } = await import('./TaskMentions');

beforeEach(() => vi.clearAllMocks());

describe('TaskMentions', () => {
  it('lists the pages that mention the task, each linking to the page', async () => {
    fetchTaskBacklinks.mockResolvedValue([makeItem({ id: 'p1', name: 'Plan.dpage' })]);
    render(<TaskMentions taskId="t1" version="" />);
    const link = await screen.findByRole('link', { name: /Plan/ });
    expect(link).toHaveAttribute('href', expect.stringContaining('p1'));
    expect(screen.getByRole('region', { name: 'Mentioned in' })).toBeInTheDocument();
    expect(fetchTaskBacklinks).toHaveBeenCalledWith('t1');
  });

  it('shows nothing when no document mentions the task', async () => {
    fetchTaskBacklinks.mockResolvedValue([]);
    render(<TaskMentions taskId="t1" version="" />);
    await Promise.resolve();
    expect(screen.queryByTestId('task-mentions')).toBeNull();
  });
});
