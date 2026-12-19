/**
 * @file authStore.ts
 * @description Who is signed in: the current user, sign-in and sign-out, registration, and the account flows reached from e-mail links.
 * Ported from planneer@a73f6b2:frontend/src/stores/authStore.ts
 *
 * The token itself is kept by the PocketBase client under the storage key `drift-auth`; this store holds the user record
 * and the state of the requests.
 * Used by: the root layout, the auth UI, the session validator and the workspace store.
 */
import { ClientResponseError, type RecordModel } from 'pocketbase';
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { getCurrentUserId, isAuthenticated, onAuthChange, pb, setKeepSignedIn } from '@/api';
import { postYardSignIn } from '@/api/suiteApi';
import { isSessionExpired } from '@frameer/lib/errors';
import { useWorkspaceStore } from './workspaceStore';

export type ThemePreference = 'light' | 'dark' | 'system';

export interface User {
  id: string;
  email: string;
  name: string;
  avatar: string;
  verified: boolean;
  timezone: string;
  theme: ThemePreference;
  /** The personal workspace the app opens first. */
  defaultWorkspace: string;
}

function asTheme(value: unknown): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}

/** Reads the fields the app uses from a users record, whatever the server sent. */
export function toUser(record: RecordModel): User {
  return {
    id: record.id,
    email: String(record.email ?? ''),
    name: String(record.name ?? ''),
    avatar: String(record.avatar ?? ''),
    verified: record.verified === true,
    timezone: String(record.timezone ?? ''),
    theme: asTheme(record.theme),
    defaultWorkspace: String(record.defaultWorkspace ?? ''),
  };
}

/** A readable message from a failed request: the server's field errors if it sent any, else its message. */
export function requestErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ClientResponseError) {
    const fields = Object.entries(error.response.data ?? {})
      .map(([field, detail]) => {
        const message = typeof detail === 'object' && detail !== null && 'message' in detail ? String(detail.message) : '';
        return message ? `${field}: ${message}` : '';
      })
      .filter(Boolean);
    if (fields.length > 0) return fields.join(' ');
    if (error.response.message) return String(error.response.message);
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function statusOf(error: unknown): number {
  return error instanceof ClientResponseError ? error.status : 0;
}

interface AuthState {
  user: User | null;
  /** True until the first check of the stored session has finished. */
  isLoading: boolean;
  /** Time of the last successful server-side check of the session (ms), 0 if none. */
  lastValidatedAt: number;
  error: string | null;

  initializeAuth: () => Promise<void>;
  /** With `keepSignedIn` false the session lasts until the tab or window closes. */
  login: (email: string, password: string, keepSignedIn?: boolean) => Promise<void>;
  /** Signs in with the id token Yard issued (the same session as a password sign-in). */
  loginWithYard: (idToken: string, nonce: string) => Promise<void>;
  register: (email: string, password: string, passwordConfirm: string, name: string) => Promise<void>;
  logout: () => void;
  confirmVerification: (token: string) => Promise<void>;
  confirmEmailChange: (token: string, password: string) => Promise<void>;
  /** Saves the profile fields the person can edit. */
  updateProfile: (changes: { name?: string; timezone?: string }) => Promise<void>;
  /** Changes the password; the session the change ended is signed in again with the new one. */
  changePassword: (oldPassword: string, password: string, passwordConfirm: string) => Promise<void>;
  /** Asks for a confirmation e-mail to the new address; the address changes when the link in it is used. */
  changeEmail: (newEmail: string) => Promise<void>;
  requestVerification: (email: string) => Promise<void>;
  clearError: () => void;
}

export const useAuthStore = create<AuthState>()(
  devtools(
    (set, get) => {
      /** Runs a request that shows progress and an error message. */
      const request = async (name: string, fallback: string, run: () => Promise<void>): Promise<void> => {
        set({ isLoading: true, error: null }, false, `${name}/start`);
        try {
          await run();
          set({ isLoading: false }, false, `${name}/success`);
        } catch (error) {
          set({ error: requestErrorMessage(error, fallback), isLoading: false }, false, `${name}/error`);
          throw error;
        }
      };

      return {
        user: null,
        isLoading: true,
        lastValidatedAt: 0,
        error: null,

        /**
         * Restores the session from the stored token. Offline, or when the server cannot be reached, the cached user
         * record is used; a rejected token signs the user out.
         */
        initializeAuth: async () => {
          set({ isLoading: true }, false, 'initializeAuth/start');
          const userId = isAuthenticated() ? getCurrentUserId() : null;
          if (!userId) {
            set({ user: null, isLoading: false, lastValidatedAt: 0 }, false, 'initializeAuth/signedOut');
            return;
          }
          try {
            const record = await pb.collection('users').getOne(userId);
            set({ user: toUser(record), isLoading: false, lastValidatedAt: Date.now() }, false, 'initializeAuth/success');
          } catch (error) {
            // A rejected token, or a user that no longer exists, ends the session.
            if (isSessionExpired(error) || statusOf(error) === 400 || statusOf(error) === 404) {
              pb.authStore.clear();
              set({ user: null, isLoading: false, lastValidatedAt: 0 }, false, 'initializeAuth/rejected');
              return;
            }
            const cached = pb.authStore.record;
            set({ user: cached ? toUser(cached) : null, isLoading: false }, false, 'initializeAuth/cached');
          }
        },

        login: async (email, password, keepSignedIn = true) => {
          await request('login', 'Sign-in failed', async () => {
            setKeepSignedIn(keepSignedIn);
            const auth = await pb.collection('users').authWithPassword(email.trim().toLowerCase(), password);
            set({ user: toUser(auth.record), lastValidatedAt: Date.now() });
          });
        },

        loginWithYard: async (idToken, nonce) => {
          await request('loginWithYard', 'Sign-in with Yard failed', async () => {
            setKeepSignedIn(true);
            const data: unknown = await postYardSignIn(idToken, nonce);
            const answer = typeof data === 'object' && data !== null ? (data as { token?: unknown; record?: unknown }) : {};
            if (typeof answer.token !== 'string' || typeof answer.record !== 'object' || answer.record === null) throw new Error('The server did not sign you in.');
            pb.authStore.save(answer.token, answer.record as RecordModel);
            set({ user: toUser(answer.record as RecordModel), lastValidatedAt: Date.now() });
          });
        },

        register: async (email, password, passwordConfirm, name) => {
          await request('register', 'Registration failed', async () => {
            setKeepSignedIn(true);
            const address = email.trim().toLowerCase();
            await pb.collection('users').create({ email: address, password, passwordConfirm, name, theme: 'system' });
            try {
              await pb.collection('users').requestVerification(address);
            } catch (error) {
              console.warn('[Auth] Could not send the verification e-mail:', error); // the account exists; not fatal
            }
            const auth = await pb.collection('users').authWithPassword(address, password);
            set({ user: toUser(auth.record), lastValidatedAt: Date.now() });
          });
        },

        logout: () => {
          pb.authStore.clear();
          set({ user: null, error: null, lastValidatedAt: 0 }, false, 'logout');
          useWorkspaceStore.getState().reset(); // the next person to sign in must not see these workspaces
        },

        confirmVerification: (token) =>
          request('confirmVerification', 'Verification failed', async () => {
            await pb.collection('users').confirmVerification(token);
            const { user } = get();
            if (user) set({ user: { ...user, verified: true } });
          }),

        confirmEmailChange: (token, password) =>
          request('confirmEmailChange', 'Confirming the new e-mail address failed', async () => {
            await pb.collection('users').confirmEmailChange(token, password);
            // The server ends every session of the account when its address changes.
            pb.authStore.clear();
            set({ user: null });
          }),

        updateProfile: (changes) =>
          request('updateProfile', 'Could not update the profile', async () => {
            const id = getCurrentUserId();
            if (!id) throw new Error('Not signed in');
            set({ user: toUser(await pb.collection('users').update(id, changes)) });
          }),

        changePassword: (oldPassword, password, passwordConfirm) =>
          request('changePassword', 'Could not change the password', async () => {
            const id = getCurrentUserId();
            const email = get().user?.email;
            if (!id || !email) throw new Error('Not signed in');
            await pb.collection('users').update(id, { oldPassword, password, passwordConfirm });
            // Changing the password ends this session's token; sign in again with the new one.
            const auth = await pb.collection('users').authWithPassword(email, password);
            set({ user: toUser(auth.record), lastValidatedAt: Date.now() });
          }),

        changeEmail: (newEmail) =>
          request('changeEmail', 'Could not request the e-mail change', async () => {
            await pb.collection('users').requestEmailChange(newEmail.trim().toLowerCase());
          }),

        requestVerification: (email) =>
          request('requestVerification', 'Could not send the verification e-mail', async () => {
            await pb.collection('users').requestVerification(email);
          }),

        clearError: () => set({ error: null }, false, 'clearError'),
      };
    },
    { name: 'AuthStore' },
  ),
);

/** Signs the store out when the client's session ends (token expired, cleared in another tab). Returns the unsubscribe function. */
export function setupAuthListener(): () => void {
  return onAuthChange((isValid) => {
    if (!isValid) {
      useAuthStore.setState({ user: null });
      useWorkspaceStore.getState().reset();
    }
  });
}
