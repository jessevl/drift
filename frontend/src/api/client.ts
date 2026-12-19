/**
 * @file client.ts
 * @description The PocketBase client: one instance for the app, signed-in state kept under the storage key `drift-auth`, and the 401 notification the session-expired prompt listens to.
 * Ported from planneer@a73f6b2:frontend/src/lib/pocketbase.ts
 *
 * Used by: stores, hooks and the auth and workspace UI, through `@/api`.
 */
import PocketBase, { BaseAuthStore } from 'pocketbase';
import { createKeepSignedInStore } from '@frameer/auth';

/** localStorage key of the signed-in user's token and record. */
export const AUTH_STORAGE_KEY = 'drift-auth';

/**
 * The server is on the same origin in production, and in development behind the Vite proxy, so phones and other
 * machines on the network reach it by the address they used for the app.
 */
function backendUrl(): string {
  return typeof window === 'undefined' ? '' : window.location.origin;
}

const authStore = createKeepSignedInStore(BaseAuthStore, AUTH_STORAGE_KEY);
export const pb = new PocketBase(backendUrl(), authStore);

/** Chooses where the next sign-in is stored: kept across restarts (true), or for this tab's session only (false). Call it before signing in. */
export function setKeepSignedIn(keep: boolean): void {
  authStore.setKeepSignedIn(keep);
}

// Requests that overlap (a listing and its prefetch) must not cancel each other.
pb.autoCancellation(false);

// SDK 0.29 clears the signed-in state on any 401. The app decides itself when a session is over: a 401 first tries
// one token refresh (useAppSession), and the offline queue and unsaved edits stay until the person chooses to sign in again.
pb.autoClearAuthStore(false);

// The account endpoints that need no session: signing in (again, after the session ended), the sign-in methods, and the
// verification, password reset and e-mail change links. PocketBase answers 401 to any request whose token loads no
// account, so a token that just died (a password change ends it) must not go along with them.
const PUBLIC_AUTH_PATH = /\/api\/suite\/(info|signin)(\?|$)|\/api\/collections\/[^/]+\/(auth-with-password|auth-with-oauth2|auth-methods|request-otp|auth-with-otp|request-verification|confirm-verification|request-password-reset|confirm-password-reset|confirm-email-change)(\?|$)/;

pb.beforeSend = (url, options) => {
  if (PUBLIC_AUTH_PATH.test(url) && options.headers) {
    const headers = { ...(options.headers as Record<string, string>) };
    delete headers.Authorization;
    options.headers = headers;
  }
  return { url, options };
};

type AuthErrorListener = () => void;
const authErrorListeners = new Set<AuthErrorListener>();

/** Subscribes to 401 responses, to offer a reconnect when the session ended while the app was open. Returns the unsubscribe function. */
export function onAuthError(listener: AuthErrorListener): () => void {
  authErrorListeners.add(listener);
  return () => {
    authErrorListeners.delete(listener);
  };
}

// Only 401 means the session ended. 403 is a permission problem and 400 a validation error.
pb.afterSend = (response, data) => {
  if (response.status === 401) {
    authErrorListeners.forEach((listener) => listener());
  }
  return data;
};

/** A PocketBase-compatible record id: 15 characters of `a-z0-9`. Clients may choose ids, which lets offline-created records be referenced before the server has seen them. */
export function generateId(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(15));
  return Array.from(bytes, (b) => chars.charAt(b % chars.length)).join('');
}

/** True when a signed-in user's token is present and not expired (checked locally). */
export function isAuthenticated(): boolean {
  return pb.authStore.isValid;
}

/** The signed-in user's id, or null. */
export function getCurrentUserId(): string | null {
  return pb.authStore.record?.id ?? null;
}

/** Subscribes to sign-in and sign-out. The callback gets whether a valid session exists. Returns the unsubscribe function. */
export function onAuthChange(callback: (isValid: boolean) => void): () => void {
  return pb.authStore.onChange(() => callback(pb.authStore.isValid));
}

/** Builds a filter with bound parameters, so user input never becomes part of the filter syntax: `safeFilter('user = {:id}', { id })`. */
export function safeFilter(template: string, params: Record<string, string | number | boolean>): string {
  return pb.filter(template, params);
}
