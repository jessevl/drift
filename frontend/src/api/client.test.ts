/**
 * @file client.test.ts
 * @description Tests that a 401 answer notifies the session-expired handling but does not sign the user out by itself (SDK 0.29 would), and that the account endpoints that need no session go without a token that may have died.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onAuthError, pb } from './client';

afterEach(() => {
  vi.restoreAllMocks();
  pb.authStore.clear();
});

describe('401 handling', () => {
  it('keeps the signed-in state and tells the listeners', async () => {
    pb.authStore.save('token-1', { id: 'u1', collectionName: 'users' } as never);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ message: 'nope' }), { status: 401, headers: { 'Content-Type': 'application/json' } }));
    const heard = vi.fn();
    const off = onAuthError(heard);

    await expect(pb.send('/api/anything', { method: 'GET' })).rejects.toMatchObject({ status: 401 });

    off();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(pb.authStore.token).toBe('token-1');
  });
});

describe('public account endpoints', () => {
  const sentHeaders = (spy: ReturnType<typeof vi.spyOn>, call = 0) => new Headers((spy.mock.calls[call]?.[1] as RequestInit | undefined)?.headers);

  it('signs in again without the stored token, which PocketBase would answer with 401', async () => {
    pb.authStore.save('dead-token', { id: 'u1', collectionName: 'users' } as never);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ token: 'new-token', record: { id: 'u1', collectionName: 'users' } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));

    await pb.collection('users').authWithPassword('a@b.c', 'secret');

    expect(sentHeaders(fetchSpy).get('Authorization')).toBeNull();
    expect(pb.authStore.token).toBe('new-token');
  });

  it('keeps the token on every other request', async () => {
    pb.authStore.save('token-1', { id: 'u1', collectionName: 'users' } as never);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));

    await pb.send('/api/workspaces', { method: 'GET' });

    expect(sentHeaders(fetchSpy).get('Authorization')).toBe('token-1');
  });
});
