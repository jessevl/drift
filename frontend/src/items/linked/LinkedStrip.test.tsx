/**
 * @file LinkedStrip.test.tsx
 * @description Tests the linked-folder strip of the Drive root: one tile per folder the server says the person sees, each marked as a link and saying it is on the server, and nothing at all when there are none.
 * Used by: Vitest.
 */
import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLinkedStore } from '@/stores/linkedStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { LinkedStrip } from './LinkedStrip';

const api = vi.hoisted(() => ({ fetchLinkedFolders: vi.fn(), fetchLinkedToken: vi.fn() }));
vi.mock('@/api/linkedApi', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/linkedApi')>()), ...api }));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, params, className, title }: { children: ReactNode; params: { name: string }; className?: string; title?: string }) => (
    <a href={`/drive/linked/${params.name}`} className={className} title={title}>
      {children}
    </a>
  ),
}));

const folder = (name: string) => ({ name, readOnly: true as const, index: { indexing: false, indexedAt: '', count: 0, truncated: false } });

beforeEach(() => {
  api.fetchLinkedFolders.mockReset();
  useLinkedStore.setState({ workspace: null, folders: [], tokens: {} });
  useWorkspaceStore.setState({ currentWorkspaceId: 'w1' });
});

describe('LinkedStrip', () => {
  it('shows a tile per linked folder', async () => {
    api.fetchLinkedFolders.mockResolvedValue([folder('media'), folder('Synology Drive')]);
    render(<LinkedStrip />);
    const nav = await screen.findByRole('navigation', { name: 'Linked folders' });
    expect(nav).toHaveTextContent('media');
    expect(screen.getByRole('link', { name: /Synology Drive/ })).toHaveAttribute('href', '/drive/linked/Synology Drive');
    expect(screen.getAllByTestId('linked-mark')).toHaveLength(2);
    expect(api.fetchLinkedFolders).toHaveBeenCalledWith('w1');
  });

  it('renders nothing when no folder is linked or shared with this person', async () => {
    api.fetchLinkedFolders.mockResolvedValue([]);
    const { container } = render(<LinkedStrip />);
    await waitFor(() => expect(api.fetchLinkedFolders).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when the list cannot be loaded', async () => {
    api.fetchLinkedFolders.mockRejectedValue(new Error('offline'));
    const { container } = render(<LinkedStrip />);
    await waitFor(() => expect(api.fetchLinkedFolders).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
