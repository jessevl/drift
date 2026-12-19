/**
 * @file InfoVersions.test.tsx
 * @description Tests the compact Versions card of the Info panel: the latest versions, and Preview and Restore on every earlier version (hover or focus), none on the current one.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import type { FileVersion } from '@/api/versionsApi';

vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push: vi.fn() } }) }));
vi.mock('@/api/versionsApi', () => ({ listVersions: vi.fn(), restoreVersion: vi.fn() }));
vi.mock('@/api/pageVersionsApi', () => ({ listPageVersions: vi.fn() }));

const { InfoVersions } = await import('./InfoVersions');
const versionsApi = await import('@/api/versionsApi');
const { useQuickLookStore } = await import('@/stores/quickLookStore');

const version = (id: string, over: Partial<FileVersion> = {}): FileVersion => ({
  id, created: '2026-01-01 10:00:00.000Z', size: 100, mime: 'text/plain', label: '', createdBy: 'u', createdByName: 'Ada', sha: id, current: false, ...over,
});
const file = makeItem({ id: 'f1', type: 'file', name: 'notes.txt', currentVersion: 'v2' });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(versionsApi.listVersions).mockResolvedValue([version('v2', { current: true }), version('v1')]);
});

describe('InfoVersions for a file', () => {
  it('shows Preview and Restore on the earlier versions only', async () => {
    render(<InfoVersions item={file} onOpen={vi.fn()} />);
    const rows = await screen.findAllByTestId('version-summary');
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).queryByRole('button')).toBeNull();
    expect(within(rows[1] as HTMLElement).getAllByRole('button').map((button) => button.getAttribute('title'))).toEqual(['Preview', 'Restore']);
  });

  it('previews the version in Quick Look and restores it from the row', async () => {
    vi.mocked(versionsApi.restoreVersion).mockResolvedValue([]);
    render(<InfoVersions item={file} onOpen={vi.fn()} />);
    await screen.findAllByTestId('version-summary');
    fireEvent.click(screen.getByRole('button', { name: /^Preview the version from/ }));
    expect(useQuickLookStore.getState().items[0]).toMatchObject({ id: 'f1', currentVersion: 'v1' });
    fireEvent.click(screen.getByRole('button', { name: /^Restore the version from/ }));
    await waitFor(() => expect(versionsApi.restoreVersion).toHaveBeenCalledWith('f1', 'v1'));
  });
});
