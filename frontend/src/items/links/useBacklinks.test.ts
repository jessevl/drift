/**
 * @file useBacklinks.test.ts
 * @description Tests that the backlinks hook asks the item endpoint for items and the task endpoint for tasks.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const fetchBacklinks = vi.fn();
const fetchTaskBacklinks = vi.fn();
vi.mock('@/api/homeApi', () => ({ fetchBacklinks: (...a: unknown[]) => fetchBacklinks(...a), fetchTaskBacklinks: (...a: unknown[]) => fetchTaskBacklinks(...a) }));

const { useBacklinks } = await import('./useBacklinks');

describe('useBacklinks', () => {
  it('reads item backlinks by default and task backlinks for a task', async () => {
    fetchBacklinks.mockResolvedValue([makeItem({ id: 'a' })]);
    fetchTaskBacklinks.mockResolvedValue([makeItem({ id: 'b' })]);
    const item = renderHook(() => useBacklinks('x'));
    await waitFor(() => expect(item.result.current?.[0]?.id).toBe('a'));
    const task = renderHook(() => useBacklinks('y', '', 'task'));
    await waitFor(() => expect(task.result.current?.[0]?.id).toBe('b'));
    expect(fetchTaskBacklinks).toHaveBeenCalledWith('y');
  });

  it('is null without a target', () => {
    expect(renderHook(() => useBacklinks(null)).result.current).toBeNull();
  });
});
