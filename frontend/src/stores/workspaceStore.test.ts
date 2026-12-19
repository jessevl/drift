/**
 * @file workspaceStore.test.ts
 * @description Tests the workspace store against a fake PocketBase client: loading memberships, the open workspace, creating a workspace, and starting offline.
 * @vitest-environment jsdom
 */
import { ClientResponseError } from 'pocketbase';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  const collections = {
    workspace_members: { getFullList: vi.fn() },
    workspaces: { create: vi.fn() },
  };
  return {
    collections,
    api: {
      pb: { collection: (name: keyof typeof collections) => collections[name] },
      getCurrentUserId: vi.fn(() => 'u1'),
      safeFilter: (template: string) => template,
    },
  };
});

vi.mock('@/api', () => fake.api);

import { WORKSPACE_STORAGE_KEY, useWorkspaceStore } from './workspaceStore';

function membership(id: string, name: string, role: string, extra: Record<string, unknown> = {}) {
  return { id: `m-${id}`, role, expand: { workspace: { id, name, owner: 'u1', isPersonal: false, storageUsed: 0, rootCount: 0, ...extra } } };
}

const networkError = () => new ClientResponseError({ status: 0, originalError: new TypeError('Failed to fetch') });

beforeEach(() => {
  vi.clearAllMocks();
  fake.api.getCurrentUserId.mockReturnValue('u1');
  useWorkspaceStore.getState().reset();
  localStorage.clear();
});

describe('which workspace a sign-in opens', () => {
  const personal = { ...membership('p', 'Personal', 'owner', { isPersonal: true }), created: '2026-01-01 10:00:00.000Z' };
  const own = { ...membership('own', 'Mine', 'owner'), created: '2026-02-01 10:00:00.000Z' };
  const invitedOld = { ...membership('a', 'Old', 'member', { owner: 'u9' }), created: '2026-03-01 10:00:00.000Z' };
  const invitedNew = { ...membership('b', 'Home and work', 'member', { owner: 'u9' }), created: '2026-04-01 10:00:00.000Z' };

  it('opens the shared workspace most recently invited to on a first sign-in', async () => {
    fake.collections.workspace_members.getFullList.mockResolvedValue([personal, own, invitedOld, invitedNew]);
    await useWorkspaceStore.getState().fetchWorkspaces();
    expect(useWorkspaceStore.getState().currentWorkspaceId).toBe('b');
  });

  it("opens someone else's Personal workspace they shared, on a first sign-in", async () => {
    const theirs = { ...membership('d', 'Home and work', 'member', { owner: 'u9', isPersonal: true }), created: '2026-05-01 10:00:00.000Z' };
    fake.collections.workspace_members.getFullList.mockResolvedValue([personal, theirs]);
    await useWorkspaceStore.getState().fetchWorkspaces();
    expect(useWorkspaceStore.getState().currentWorkspaceId).toBe('d');
  });

  it('opens Personal on a first sign-in when nothing was shared', async () => {
    fake.collections.workspace_members.getFullList.mockResolvedValue([personal, own]);
    await useWorkspaceStore.getState().fetchWorkspaces();
    expect(useWorkspaceStore.getState().currentWorkspaceId).toBe('p');
  });

  it('reopens the workspace last used on this device after signing out and in', async () => {
    fake.collections.workspace_members.getFullList.mockResolvedValue([personal, invitedNew]);
    await useWorkspaceStore.getState().fetchWorkspaces();
    useWorkspaceStore.getState().setCurrentWorkspace('p');
    useWorkspaceStore.getState().reset(); // sign-out
    await useWorkspaceStore.getState().fetchWorkspaces();
    expect(useWorkspaceStore.getState().currentWorkspaceId).toBe('p');
  });

  it('keeps one memory per person on a shared device', async () => {
    fake.collections.workspace_members.getFullList.mockResolvedValue([personal, invitedNew]);
    await useWorkspaceStore.getState().fetchWorkspaces();
    useWorkspaceStore.getState().setCurrentWorkspace('p');
    useWorkspaceStore.getState().reset();
    fake.api.getCurrentUserId.mockReturnValue('u2');
    await useWorkspaceStore.getState().fetchWorkspaces();
    expect(useWorkspaceStore.getState().currentWorkspaceId).toBe('b');
  });
});

describe('fetchWorkspaces', () => {
  it('maps memberships to workspaces with the caller\'s role and opens the first', async () => {
    fake.collections.workspace_members.getFullList.mockResolvedValue([
      membership('w1', 'Personal', 'owner', { isPersonal: true }),
      membership('w2', 'Team', 'member'),
    ]);
    await useWorkspaceStore.getState().fetchWorkspaces();
    const { workspaces, currentWorkspaceId, currentWorkspace } = useWorkspaceStore.getState();
    expect(workspaces.map((w) => [w.id, w.role, w.isPersonal])).toEqual([['w1', 'owner', true], ['w2', 'member', false]]);
    expect(currentWorkspaceId).toBe('w1');
    expect(currentWorkspace?.name).toBe('Personal');
  });

  it('keeps the open workspace while it is still there, and falls back to the first when it is gone', async () => {
    fake.collections.workspace_members.getFullList.mockResolvedValue([membership('w1', 'Personal', 'owner'), membership('w2', 'Team', 'admin')]);
    await useWorkspaceStore.getState().fetchWorkspaces();
    useWorkspaceStore.getState().setCurrentWorkspace('w2');

    await useWorkspaceStore.getState().fetchWorkspaces();
    expect(useWorkspaceStore.getState().currentWorkspaceId).toBe('w2');

    fake.collections.workspace_members.getFullList.mockResolvedValue([membership('w1', 'Personal', 'owner')]);
    await useWorkspaceStore.getState().fetchWorkspaces();
    expect(useWorkspaceStore.getState().currentWorkspaceId).toBe('w1');
  });

  it('skips memberships whose workspace was not expanded', async () => {
    fake.collections.workspace_members.getFullList.mockResolvedValue([{ id: 'm1', role: 'member', expand: {} }, membership('w1', 'Team', 'member')]);
    await useWorkspaceStore.getState().fetchWorkspaces();
    expect(useWorkspaceStore.getState().workspaces).toHaveLength(1);
  });

  it('records the error and rethrows', async () => {
    fake.collections.workspace_members.getFullList.mockRejectedValue(new Error('server down'));
    await expect(useWorkspaceStore.getState().fetchWorkspaces()).rejects.toThrow('server down');
    expect(useWorkspaceStore.getState()).toMatchObject({ error: 'server down', isLoading: false });
  });
});

describe('initializeWorkspace', () => {
  it('fails for an account without any workspace instead of inventing one', async () => {
    fake.collections.workspace_members.getFullList.mockResolvedValue([]);
    await expect(useWorkspaceStore.getState().initializeWorkspace()).rejects.toThrow('no workspace');
    expect(fake.collections.workspaces.create).not.toHaveBeenCalled();
  });

  it('starts from the remembered workspaces when the server cannot be reached', async () => {
    useWorkspaceStore.setState({
      workspaces: [{ id: 'w1', name: 'Personal', owner: 'u1', isPersonal: true, storageUsed: 0, rootCount: 0, role: 'owner' }],
      currentWorkspaceId: 'w1',
    });
    fake.collections.workspace_members.getFullList.mockRejectedValue(networkError());
    await useWorkspaceStore.getState().initializeWorkspace();
    expect(useWorkspaceStore.getState().currentWorkspace?.id).toBe('w1');
  });

  it('fails when offline with nothing remembered', async () => {
    fake.collections.workspace_members.getFullList.mockRejectedValue(networkError());
    await expect(useWorkspaceStore.getState().initializeWorkspace()).rejects.toBeDefined();
  });
});

describe('createWorkspace', () => {
  it('lets the server set owner and membership, then reloads the list', async () => {
    fake.collections.workspaces.create.mockResolvedValue({ id: 'w3', name: 'Side project', owner: 'u1', isPersonal: false, storageUsed: 0, rootCount: 0 });
    fake.collections.workspace_members.getFullList.mockResolvedValue([membership('w1', 'Personal', 'owner'), membership('w3', 'Side project', 'owner')]);
    const created = await useWorkspaceStore.getState().createWorkspace('  Side project ');
    expect(fake.collections.workspaces.create).toHaveBeenCalledWith({ name: 'Side project' });
    expect(created.id).toBe('w3');
    expect(useWorkspaceStore.getState().workspaces.map((w) => w.id)).toEqual(['w1', 'w3']);
  });
});

describe('persistence', () => {
  it('remembers the open workspace and the list under drift-workspace', async () => {
    fake.collections.workspace_members.getFullList.mockResolvedValue([membership('w1', 'Personal', 'owner')]);
    await useWorkspaceStore.getState().fetchWorkspaces();
    expect(WORKSPACE_STORAGE_KEY).toBe('drift-workspace');
    const stored: unknown = JSON.parse(localStorage.getItem(WORKSPACE_STORAGE_KEY) ?? 'null');
    expect(stored).toMatchObject({ state: { currentWorkspaceId: 'w1', workspaces: [{ id: 'w1' }] } });
  });
});
