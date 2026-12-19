/**
 * @file signOut.test.tsx
 * @description Signing out removes the page drafts kept in localStorage (page contents typed but not yet saved are private data) and logs out.
 */
import { beforeEach, expect, it, vi } from 'vitest';

const logout = vi.fn();
vi.mock('@frameer/shell/suiteApps', () => ({ resetSuiteApps: vi.fn() }));
vi.mock('@/offline/deviceDeps', () => ({ clearDeviceFiles: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/stores/authStore', () => ({ useAuthStore: { getState: () => ({ logout }) } }));
vi.mock('@/stores/listingCache', () => ({ clearCachedListings: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/stores/undoLog', () => ({ clearUndoLog: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/stores/workspaceStore', () => ({ useWorkspaceStore: { getState: () => ({ currentWorkspaceId: 'w1' }) } }));
vi.mock('@/sync/engine', () => ({ syncEngine: { clearWorkspace: vi.fn().mockResolvedValue(undefined) } }));

const { signOut } = await import('./signOut');
const { writeDraft } = await import('@/sync/pageDraft');

beforeEach(() => localStorage.clear());

it('removes every page draft from the device and logs out', async () => {
  writeDraft('page1', 'h', '{"b0":{}}');
  writeDraft('page2', 'h', '{"b0":{}}');
  localStorage.setItem('theme', 'dark');
  await signOut();
  expect(Object.keys(localStorage)).toEqual(['theme']);
  expect(logout).toHaveBeenCalledOnce();
});
