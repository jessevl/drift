/**
 * @file config.ts
 * @description App-wide timing constants and the limits of the task form.
 * Ported from planneer@a73f6b2:frontend/src/lib/config.ts (the validation, connection, retry, subtask and form settings, and the dev loggers)
 *
 * Pagination constants belong to the stores that use them.
 * Used by: the session and workspace validators, the sync engine, the tasks store, the task form.
 */

/** Subtasks change in quick succession (ticking several off), so their sync is batched. */
export const SUBTASKS = {
  /** Debounce delay for syncing subtask changes (ms). */
  SYNC_DELAY_MS: 500,
} as const;

/** Limits of the task form. */
export const FORM_VALIDATION = {
  TASK_TITLE_MAX_LENGTH: 200,
  TASK_DESCRIPTION_MAX_LENGTH: 2000,
} as const;

export const VALIDATION = {
  /** Wait after sign-in before the first session check, so startup requests settle first (ms). */
  SESSION_VALIDATION_DELAY_MS: 1_000,
  /** Wait before the first workspace membership check (ms). */
  WORKSPACE_VALIDATION_DELAY_MS: 5_000,
} as const;

export const CONNECTION = {
  /** How often to poll the backend health check (ms). */
  HEALTH_CHECK_POLL_INTERVAL_MS: 30_000,
  /** Timeout for a health check request (ms). */
  HEALTH_CHECK_TIMEOUT_MS: 5_000,
  /** Delay before the sync engine processes its queue, so rapid changes batch up (ms). */
  SYNC_DEBOUNCE_MS: 100,
  /** Delay after a push before the record is no longer protected from its own realtime echo (ms). */
  SYNC_SSE_IGNORE_DELAY_MS: 500,
} as const;

export const RETRY = {
  /** First retry delay (ms). */
  INITIAL_DELAY_MS: 1_000,
  /** Backoff multiplier. */
  BACKOFF_FACTOR: 2,
  /** Longest backoff for a queued operation or upload (ms). */
  SYNC_QUEUE_MAX_BACKOFF_MS: 60_000,
} as const;

/** True when running under the Vite dev server. */
const isDev = import.meta.env.DEV;

/** Logs only in development; for verbose sync debugging that must not reach production. */
export function devLog(prefix: string, ...args: unknown[]): void {
  if (isDev) console.log(prefix, ...args);
}

/** Warns only in development. */
export function devWarn(prefix: string, ...args: unknown[]): void {
  if (isDev) console.warn(prefix, ...args);
}
