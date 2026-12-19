/**
 * @file authStore.test.ts
 * @description Tests the auth store against a fake PocketBase client: restoring a session, sign-in and sign-out, error messages, and the account flows.
 */
import { ClientResponseError } from 'pocketbase';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  const users = {
    getOne: vi.fn(),
    authWithPassword: vi.fn(),
    create: vi.fn(),
    requestVerification: vi.fn(),
    confirmVerification: vi.fn(),
    confirmEmailChange: vi.fn(),
  };
  const state = { valid: false, record: null as { id: string } | null, cleared: 0 };
  return {
    users,
    state,
    api: {
      pb: {
        collection: () => users,
        authStore: {
          get record() {
            return state.record;
          },
          clear: () => {
            state.cleared += 1;
            state.valid = false;
            state.record = null;
          },
        },
      },
      isAuthenticated: () => state.valid,
      getCurrentUserId: () => state.record?.id ?? null,
      onAuthChange: vi.fn(),
      setKeepSignedIn: vi.fn(),
    },
  };
});

vi.mock('@/api', () => fake.api);

import { requestErrorMessage, toUser, useAuthStore } from './authStore';

const RECORD = { id: 'u1', email: 'a@b.co', name: 'Ada', verified: true, theme: 'dark', defaultWorkspace: 'w1', avatar: '', timezone: 'UTC' };

function failure(status: number, response: Record<string, unknown> = {}): ClientResponseError {
  return new ClientResponseError({ status, response, url: 'http://localhost/api' });
}

beforeEach(() => {
  vi.clearAllMocks();
  fake.state.valid = false;
  fake.state.record = null;
  fake.state.cleared = 0;
  useAuthStore.setState({ user: null, isLoading: true, lastValidatedAt: 0, error: null });
});

describe('toUser', () => {
  it('reads the fields the app uses and defaults the rest', () => {
    expect(toUser({ ...RECORD, collectionId: 'c', collectionName: 'users' })).toEqual({
      id: 'u1', email: 'a@b.co', name: 'Ada', avatar: '', verified: true, timezone: 'UTC', theme: 'dark', defaultWorkspace: 'w1',
    });
    const bare = toUser({ id: 'u2', collectionId: 'c', collectionName: 'users' });
    expect(bare).toMatchObject({ id: 'u2', email: '', verified: false, theme: 'system', defaultWorkspace: '' });
  });
});

describe('requestErrorMessage', () => {
  it('prefers the field errors the server sent', () => {
    const error = failure(400, { message: 'Failed to create record.', data: { email: { code: 'x', message: 'Already in use.' }, name: { message: 'Required.' } } });
    expect(requestErrorMessage(error, 'fallback')).toBe('email: Already in use. name: Required.');
  });

  it('falls back to the server message, the error message, then the fallback', () => {
    expect(requestErrorMessage(failure(400, { message: 'Failed to authenticate.' }), 'fallback')).toBe('Failed to authenticate.');
    expect(requestErrorMessage(new Error('boom'), 'fallback')).toBe('boom');
    expect(requestErrorMessage('???', 'fallback')).toBe('fallback');
  });
});

describe('initializeAuth', () => {
  it('is signed out without a stored session', async () => {
    await useAuthStore.getState().initializeAuth();
    expect(useAuthStore.getState()).toMatchObject({ user: null, isLoading: false });
    expect(fake.users.getOne).not.toHaveBeenCalled();
  });

  it('loads the user from the server', async () => {
    fake.state.valid = true;
    fake.state.record = { id: 'u1' };
    fake.users.getOne.mockResolvedValue(RECORD);
    await useAuthStore.getState().initializeAuth();
    const { user, lastValidatedAt, isLoading } = useAuthStore.getState();
    expect(user?.email).toBe('a@b.co');
    expect(lastValidatedAt).toBeGreaterThan(0);
    expect(isLoading).toBe(false);
  });

  it.each([401, 404])('signs out when the server answers %i', async (status) => {
    fake.state.valid = true;
    fake.state.record = { id: 'u1' };
    fake.users.getOne.mockRejectedValue(failure(status));
    await useAuthStore.getState().initializeAuth();
    expect(useAuthStore.getState().user).toBeNull();
    expect(fake.state.cleared).toBe(1);
  });

  it('keeps the cached user when the server cannot be reached', async () => {
    fake.state.valid = true;
    fake.state.record = RECORD;
    fake.users.getOne.mockRejectedValue(new ClientResponseError({ status: 0, isAbort: false, originalError: new TypeError('Failed to fetch') }));
    await useAuthStore.getState().initializeAuth();
    expect(useAuthStore.getState().user?.id).toBe('u1');
    expect(fake.state.cleared).toBe(0);
  });
});

describe('login and logout', () => {
  it('signs in with a normalized e-mail address', async () => {
    fake.users.authWithPassword.mockResolvedValue({ record: RECORD });
    await useAuthStore.getState().login('  A@B.co ', 'secret-pass');
    expect(fake.users.authWithPassword).toHaveBeenCalledWith('a@b.co', 'secret-pass');
    expect(useAuthStore.getState()).toMatchObject({ user: { id: 'u1' }, isLoading: false, error: null });
  });

  it('keeps the error and rethrows when sign-in fails', async () => {
    fake.users.authWithPassword.mockRejectedValue(failure(400, { message: 'Failed to authenticate.' }));
    await expect(useAuthStore.getState().login('a@b.co', 'wrong')).rejects.toBeInstanceOf(ClientResponseError);
    expect(useAuthStore.getState()).toMatchObject({ user: null, isLoading: false, error: 'Failed to authenticate.' });
    useAuthStore.getState().clearError();
    expect(useAuthStore.getState().error).toBeNull();
  });

  it('logout clears the session and the user', async () => {
    fake.users.authWithPassword.mockResolvedValue({ record: RECORD });
    await useAuthStore.getState().login('a@b.co', 'secret-pass');
    useAuthStore.getState().logout();
    expect(useAuthStore.getState()).toMatchObject({ user: null, lastValidatedAt: 0 });
    expect(fake.state.cleared).toBe(1);
  });
});

describe('register', () => {
  it('creates the account, asks for verification and signs in', async () => {
    fake.users.create.mockResolvedValue(RECORD);
    fake.users.authWithPassword.mockResolvedValue({ record: RECORD });
    await useAuthStore.getState().register('A@B.co', 'secret-pass', 'secret-pass', 'Ada');
    expect(fake.users.create).toHaveBeenCalledWith({ email: 'a@b.co', password: 'secret-pass', passwordConfirm: 'secret-pass', name: 'Ada', theme: 'system' });
    expect(fake.users.requestVerification).toHaveBeenCalledWith('a@b.co');
    expect(useAuthStore.getState().user?.id).toBe('u1');
  });

  it('still signs in when the verification e-mail cannot be sent', async () => {
    fake.users.create.mockResolvedValue(RECORD);
    fake.users.requestVerification.mockRejectedValue(new Error('no mail server'));
    fake.users.authWithPassword.mockResolvedValue({ record: RECORD });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await useAuthStore.getState().register('a@b.co', 'secret-pass', 'secret-pass', 'Ada');
    expect(useAuthStore.getState().user?.id).toBe('u1');
  });
});

describe('account links', () => {
  it('marks the signed-in user verified', async () => {
    useAuthStore.setState({ user: toUser({ ...RECORD, verified: false, collectionId: 'c', collectionName: 'users' }) });
    await useAuthStore.getState().confirmVerification('token');
    expect(fake.users.confirmVerification).toHaveBeenCalledWith('token');
    expect(useAuthStore.getState().user?.verified).toBe(true);
  });

  it('signs out after an e-mail change, which ends every session', async () => {
    useAuthStore.setState({ user: toUser({ ...RECORD, collectionId: 'c', collectionName: 'users' }) });
    await useAuthStore.getState().confirmEmailChange('token', 'secret-pass');
    expect(useAuthStore.getState().user).toBeNull();
    expect(fake.state.cleared).toBe(1);
  });
});
