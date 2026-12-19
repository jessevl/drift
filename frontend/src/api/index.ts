/**
 * @file index.ts
 * @description The API layer's public surface. Components and stores import from here, never from `pocketbase` directly.
 * Ported from planneer@a73f6b2:frontend/src/api/index.ts
 *
 * Exports only what is used; the item, task and search APIs are added by the steps that need them.
 */
export { generateId, getCurrentUserId, isAuthenticated, onAuthChange, onAuthError, pb, safeFilter, setKeepSignedIn } from './client';
