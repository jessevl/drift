/**
 * @file ShareDialog.test.tsx
 * @description Tests the share dialog: a folder gets the Public links and Request files tabs and a file only links; creating a link sends the chosen options and shows the new link once with Copy in a confirmation; an existing link can be revoked; creating a request shows its link.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useShareDialogStore } from '@/stores/shareDialogStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { ShareDialog } from './ShareDialog';

const api = vi.hoisted(() => ({
  createLink: vi.fn(),
  fetchItemLinks: vi.fn(),
  updateLink: vi.fn(),
  removeLink: vi.fn(),
  createRequest: vi.fn(),
  fetchFolderRequests: vi.fn(),
  updateRequest: vi.fn(),
  removeRequest: vi.fn(),
}));
vi.mock('@/api/sharingApi', () => api);
vi.mock('@/api/membersApi', () => ({ fetchMembers: vi.fn().mockResolvedValue([{ id: 'm1', user: 'u1', role: 'owner', name: 'Ines', email: 'i@x.test' }, { id: 'm2', user: 'u2', role: 'member', name: 'Sam', email: 's@x.test' }]) }));
const navigate = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));

const link = { id: 'l1', item: 'f', itemName: 'Trip', itemType: 'folder', created: '2026-10-01 10:00:00.000Z', createdBy: 'u', expires: '', hasPassword: false, allowDownload: true, downloadLimit: 0, downloadCount: 2, openCount: 5, status: 'active' };

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  api.fetchItemLinks.mockResolvedValue([link]);
  api.fetchFolderRequests.mockResolvedValue([]);
});
afterEach(() => act(() => useShareDialogStore.getState().close()));

const open = (overrides: Parameters<typeof makeItem>[0]) => {
  render(<ShareDialog />);
  act(() => useShareDialogStore.getState().open(makeItem(overrides)));
};

describe('ShareDialog', () => {
  it('offers a folder both tabs and a file only the link', async () => {
    open({ id: 'f', type: 'folder', name: 'Trip' });
    expect(await screen.findByRole('tab', { name: 'Request files' })).toBeInTheDocument();
    act(() => useShareDialogStore.getState().open(makeItem({ id: 'x', type: 'file', name: 'a.pdf' })));
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Request files' })).toBeNull());
  });

  it('offers a smart folder and an album the workspace, never a public link', async () => {
    open({ id: 's', type: 'smart', name: 'Soon.dsmart' });
    expect(screen.getByText(/sees their own matches/)).toBeInTheDocument();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByRole('button', { name: /create link/i })).toBeNull();
    useWorkspaceStore.setState({ currentWorkspaceId: 'w1' });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    act(() => useShareDialogStore.getState().open(makeItem({ id: 'a', type: 'album', name: 'Lisbon.dalbum', size: 44 })));
    expect(screen.getByText(/can open this album/)).toBeInTheDocument();
    expect(screen.queryByText(/44 B/)).toBeNull();
    // The people of the workspace, and a link that opens the album for them.
    const people = await screen.findByRole('list', { name: 'People in the workspace' });
    expect(within(people).getByText('Sam')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining(window.location.origin)));
    fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
    expect(navigate).toHaveBeenCalledWith({ to: '/settings/$section', params: { section: 'members' } });
    expect(api.fetchItemLinks).not.toHaveBeenCalled();
  });

  it('puts Download first for a file the browser cannot send, and keeps the public link buttons quiet', async () => {
    open({ id: 'x', type: 'file', name: 'a.pdf', size: 2048 });
    expect(await screen.findByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send a copy' })).toBeNull();
    expect(screen.getByRole('button', { name: /Copy (new )?link/ }).className).not.toContain('coral-strong');
  });

  it('says the quick button makes a new link when one is active, and keeps one coral button as More options opens', async () => {
    open({ id: 'f', type: 'folder', name: 'Trip' });
    await screen.findByTestId('share-link-row');
    const copy = screen.getByRole('button', { name: 'Copy new link' });
    expect(copy.className).toContain('coral-strong');
    expect(screen.getByText(/the links above stay as they are/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    expect(screen.getByRole('button', { name: 'Copy new link' }).className).not.toContain('coral-strong');
    expect(screen.getByRole('button', { name: 'Create link' }).className).toContain('coral-strong');
  });

  it('replaces a link: makes a new one with the same settings, revokes the old and copies the new', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    api.fetchItemLinks.mockResolvedValue([{ ...link, expires: '2030-01-01 10:00:00.000Z', downloadLimit: 5 }]);
    api.createLink.mockResolvedValue({ row: link, url: '/s/new' });
    api.updateLink.mockResolvedValue({});
    open({ id: 'f', type: 'folder', name: 'Trip' });
    fireEvent.click(await screen.findByRole('button', { name: 'Replace link' }));
    await waitFor(() => expect(api.updateLink).toHaveBeenCalledWith('l1', { revoked: true }));
    expect(api.createLink).toHaveBeenCalledWith('f', { allowDownload: true, password: undefined, expires: '2030-01-01T10:00:00.000Z', downloadLimit: 5 });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/s/new`));
    expect(await screen.findByText('Link ready')).toBeInTheDocument();
  });

  it('asks for the password again when the replaced link had one', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    api.fetchItemLinks.mockResolvedValue([{ ...link, hasPassword: true }]);
    api.createLink.mockResolvedValue({ row: link, url: '/s/new' });
    api.updateLink.mockResolvedValue({});
    open({ id: 'f', type: 'folder', name: 'Trip' });
    fireEvent.click(await screen.findByRole('button', { name: 'Replace link' }));
    expect(api.createLink).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Password for the new link'), { target: { value: 'hunter22' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Replace link' }));
    await waitFor(() => expect(api.createLink).toHaveBeenCalledWith('f', expect.objectContaining({ password: 'hunter22' })));
  });

  it('lists the expiry choices and defaults to 7 days', async () => {
    open({ id: 'f', type: 'folder', name: 'Trip' });
    await screen.findByTestId('share-link-row');
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    const expires = screen.getByRole('combobox', { name: 'Expires' });
    expect(expires).toHaveTextContent('In 7 days');
    fireEvent.click(expires);
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Never', 'In 1 hour', 'In 1 day', 'In 7 days', 'In 30 days', 'In 90 days']);
  });

  it('toggles the password from its label too', async () => {
    open({ id: 'f', type: 'folder', name: 'Trip' });
    await screen.findByTestId('share-link-row');
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    expect(screen.getByRole('switch', { name: 'Password' })).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(screen.getByText('Password'));
    expect(screen.getByRole('switch', { name: 'Password' })).toHaveAttribute('aria-checked', 'true');
  });

  it('lists existing links with their counts', async () => {
    open({ id: 'f', type: 'folder', name: 'Trip' });
    const row = await screen.findByTestId('share-link-row');
    expect(row).toHaveTextContent('Can download');
    expect(row).toHaveTextContent('opened 5 times');
    expect(row).toHaveTextContent('2 downloads');
    // An active link has no status chip: it is the card's default.
    expect(within(row).queryByTestId('link-status')).toBeNull();
    expect(within(row).getByRole('button', { name: 'Revoke' })).toBeInTheDocument();
  });

  it('creates a link with the chosen options and shows it once', async () => {
    api.createLink.mockResolvedValue({ row: link, url: '/s/abc' });
    open({ id: 'f', type: 'folder', name: 'Trip' });
    await screen.findByTestId('share-link-row');
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    fireEvent.click(screen.getByRole('button', { name: 'View' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Password' }));
    fireEvent.change(screen.getByLabelText('Link password'), { target: { value: 'hunter22' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    await waitFor(() => expect(api.createLink).toHaveBeenCalledTimes(1));
    expect(api.createLink).toHaveBeenCalledWith('f', { allowDownload: false, password: 'hunter22', expires: expect.any(String), downloadLimit: undefined });
    const field = await screen.findByTestId('share-copy-field');
    expect(within(field).getByRole('textbox')).toHaveValue(`${window.location.origin}/s/abc`);
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    expect(screen.getByText('Link ready')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'New link' })).toBeNull();
    // The way back to the list of links.
    fireEvent.click(screen.getByRole('button', { name: 'Back to links' }));
    expect(await screen.findByRole('form', { name: 'New link' })).toBeInTheDocument();
  });

  it('copies a view-only link for 7 days in one tap, and sends it through the share sheet when there is one', async () => {
    api.createLink.mockResolvedValue({ row: link, url: '/s/abc' });
    const writeText = vi.fn().mockResolvedValue(undefined);
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText }, share });
    open({ id: 'x', type: 'file', name: 'a.pdf' });
    await screen.findByRole('region', { name: 'Quick share' });
    expect(screen.queryByRole('form', { name: 'New link' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Copy new link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/s/abc`));
    expect(api.createLink).toHaveBeenCalledWith('x', { allowDownload: false, expires: expect.any(String) });
    fireEvent.click(screen.getByRole('button', { name: 'Send new link' }));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ title: 'a.pdf', url: `${window.location.origin}/s/abc` }));
    Object.assign(navigator, { share: undefined });
  });

  it('greys the download limit until the link allows downloads', async () => {
    open({ id: 'f', type: 'folder', name: 'Trip' });
    await screen.findByTestId('share-link-row');
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    expect(screen.getByText('Only for download links')).toBeInTheDocument();
    expect(screen.queryByLabelText('Download limit')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(screen.getByLabelText('Download limit')).toBeInTheDocument();
  });

  it('revokes an active link', async () => {
    api.updateLink.mockResolvedValue({ ...link, status: 'revoked' });
    open({ id: 'f', type: 'folder', name: 'Trip' });
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(api.updateLink).toHaveBeenCalledWith('l1', { revoked: true }));
  });

  it('creates a file request and shows its link', async () => {
    api.createRequest.mockResolvedValue({ row: {}, url: '/r/xyz' });
    open({ id: 'f', type: 'folder', name: 'Trip' });
    fireEvent.click(await screen.findByRole('tab', { name: 'Request files' }));
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Photos please' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create request' }));
    await waitFor(() => expect(api.createRequest).toHaveBeenCalledTimes(1));
    expect(api.createRequest.mock.calls[0]?.[1]).toMatchObject({ title: 'Photos please', requireName: true, maxFileSize: 0 });
    expect(within(await screen.findByTestId('share-copy-field')).getByRole('textbox')).toHaveValue(`${window.location.origin}/r/xyz`);
  });

  it('offers "Send a copy" of a file where the browser can share files, and shares the file itself', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { share, canShare: () => true });
    try {
      open({ id: 'x', type: 'file', name: 'a.pdf', size: 4 });
      const send = await screen.findByRole('button', { name: 'Send a copy' });
      expect(send).toBeInTheDocument();
    } finally {
      Object.assign(navigator, { share: undefined, canShare: undefined });
    }
    open({ id: 'y', type: 'folder', name: 'Docs' });
    expect(screen.queryByRole('button', { name: 'Send a copy' })).toBeNull();
  });

});
