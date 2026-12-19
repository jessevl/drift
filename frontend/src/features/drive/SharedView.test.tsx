/**
 * @file SharedView.test.tsx
 * @description Tests the Shared view: links and requests the person made with their status, opens and downloads; Revoke asks the server and reloads; an empty workspace says nothing is shared.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { SharedView } from './SharedView';

const api = vi.hoisted(() => ({ fetchMySharing: vi.fn(), updateLink: vi.fn(), removeLink: vi.fn(), updateRequest: vi.fn(), removeRequest: vi.fn() }));
vi.mock('@/api/sharingApi', () => api);

const base = { created: '2026-10-10 10:00:00.000Z', createdBy: 'u', expires: '', hasPassword: false, allowDownload: true, downloadLimit: 0, downloadCount: 0, openCount: 0 };
const active = { ...base, id: 'a', item: 'i1', itemName: 'Trip.dpage', itemType: 'page', status: 'active', openCount: 4, downloadCount: 1 };
const revoked = { ...base, id: 'b', item: 'i2', itemName: 'Old', itemType: 'folder', status: 'revoked' };
const request = { id: 'r', folder: 'f', folderName: 'Inbox', title: 'Photos', message: '', created: base.created, createdBy: 'u', expires: '', maxFileSize: 0, requireName: true, receivedCount: 3, status: 'active' };

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  useWorkspaceStore.setState({ currentWorkspaceId: 'w1' });
});

describe('SharedView', () => {
  it('lists links with status, opens and downloads, and requests with their count', async () => {
    api.fetchMySharing.mockResolvedValue({ shares: [active, revoked], requests: [request] });
    render(<SharedView />);
    const rows = await screen.findAllByTestId('shared-link-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByTestId('link-status')).toHaveTextContent('Active');
    expect(rows[0]).toHaveTextContent('4 opens');
    expect(rows[0]).toHaveTextContent('1 download');
    expect(within(rows[1] as HTMLElement).getByTestId('link-status')).toHaveTextContent('Revoked');
    expect(screen.getByTestId('shared-request-row')).toHaveTextContent('3 files received');
    expect(api.fetchMySharing).toHaveBeenCalledWith('w1');
  });

  it('revokes an active link and reloads', async () => {
    api.fetchMySharing.mockResolvedValue({ shares: [active], requests: [] });
    api.updateLink.mockResolvedValue({ ...active, status: 'revoked' });
    render(<SharedView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke the link to Trip.dpage' }));
    await waitFor(() => expect(api.updateLink).toHaveBeenCalledWith('a', { revoked: true }));
    await waitFor(() => expect(api.fetchMySharing).toHaveBeenCalledTimes(2));
  });

  it('says so when nothing is shared', async () => {
    api.fetchMySharing.mockResolvedValue({ shares: [], requests: [] });
    render(<SharedView />);
    expect(await screen.findByTestId('shared-empty')).toBeInTheDocument();
  });
});
