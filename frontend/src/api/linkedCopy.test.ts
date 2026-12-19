/**
 * @file linkedCopy.test.ts
 * @description Tests Copy into Drive's follow-up: the job is polled until it is done and the toast says how many files were copied and how many could not be; a refused start and a failed job are errors.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useToastStore } from '@frameer/components';
import { copyLinkedIntoDrive } from './linkedCopy';

const api = vi.hoisted(() => ({ startLinkedCopy: vi.fn(), fetchJob: vi.fn() }));
vi.mock('./linkedApi', () => ({ startLinkedCopy: api.startLinkedCopy }));
vi.mock('./jobsApi', () => ({ fetchJob: api.fetchJob }));

const messages = () => useToastStore.getState().toasts.map((t) => t.message);

beforeEach(() => {
  api.startLinkedCopy.mockReset();
  api.fetchJob.mockReset();
  useToastStore.setState({ toasts: [] });
});

describe('copyLinkedIntoDrive', () => {
  it('follows the job and reports copied files', async () => {
    api.startLinkedCopy.mockResolvedValue('j1');
    api.fetchJob
      .mockResolvedValueOnce({ id: 'j1', state: 'running', done: 1, total: 3, error: '' })
      .mockResolvedValueOnce({ id: 'j1', state: 'done', done: 3, total: 3, error: '', result: { copied: 2, skipped: 1, failed: [] } });
    await copyLinkedIntoDrive('w1', 'media', 'docs', '', 1);
    expect(api.startLinkedCopy).toHaveBeenCalledWith('w1', 'media', 'docs', '');
    expect(messages()).toEqual(['Copied 3 files into Drive']);
  });

  it('says how many files could not be copied', async () => {
    api.startLinkedCopy.mockResolvedValue('j1');
    api.fetchJob.mockResolvedValue({ id: 'j1', state: 'done', done: 2, total: 2, error: '', result: { copied: 1, skipped: 0, failed: [{ path: 'x', reason: 'name' }] } });
    await copyLinkedIntoDrive('w1', 'media', 'docs', 'f1', 1);
    expect(messages()[0]).toBe('Copied 1 file into Drive. 1 file could not be copied.');
  });

  it('shows the error of a job that failed, and of a start that was refused', async () => {
    api.startLinkedCopy.mockResolvedValueOnce('j1');
    api.fetchJob.mockResolvedValue({ id: 'j1', state: 'failed', done: 0, total: 1, error: 'no space' });
    await copyLinkedIntoDrive('w1', 'media', 'a', '', 1);
    expect(messages()).toEqual(['no space']);
    useToastStore.setState({ toasts: [] });
    api.startLinkedCopy.mockRejectedValueOnce(new Error('Read-only. Lives on the server\'s disk.'));
    await copyLinkedIntoDrive('w1', 'media', 'a', '', 1);
    expect(messages()).toEqual(["Read-only. Lives on the server's disk."]);
  });
});
