/**
 * @file ports.ts
 * @description The e2e backends and which one a worker uses. `make e2e` starts one backend per Playwright worker, each with its own data directory (so its own demo user's workspace, tasks and settings) and each serving its own copy of the production build in frontend/dist. A worker talks only to its own backend, so one spec's cleanup never deletes what a spec in another worker is writing, and every spec can run in parallel. The seed user (photos, memories, albums, scale) exists on the first backend only; those projects pin their base URL to it.
 * Ported from harbour: frontend/e2e/ports.ts
 * Used by: playwright.config.ts, global.setup.ts, the specs that open a context with a saved session
 *
 * Playwright sets TEST_PARALLEL_INDEX (0 … workers − 1) in every worker process before it loads this file, and a worker started again after a failed test keeps its index, so it comes back to the same backend. The runner process itself has no index and reads 0.
 */

/** How many workers, and so how many backends. E2E_WORKERS overrides it; `--workers` on the command line must not exceed it. */
export const E2E_WORKERS = Math.max(1, Number(process.env.E2E_WORKERS ?? 4));

/** The first backend's port; the others follow it. E2E_BACKEND_PORT moves the block (parallel runs, a running `make dev`). */
export const BASE_PORT = Number(process.env.E2E_BACKEND_PORT ?? '8090');

/** The port of backend number `index`. */
export function backendPort(index: number): number {
  return BASE_PORT + index;
}

/** The port of this worker's own backend. */
export const OWN_PORT = backendPort(Number(process.env.TEST_PARALLEL_INDEX ?? 0));

/** The demo user's saved session for the backend on `port`; global.setup.ts writes one per backend. */
export function demoStateFor(port: number): string {
  return `e2e/.auth/demo-${port}.json`;
}

/** The demo session of this worker's own backend. */
export const DEMO_STATE = demoStateFor(OWN_PORT);

/** The seed user's session: the seed user lives on the first backend only. */
export const SEED_STATE = `e2e/.auth/seed-${BASE_PORT}.json`;

/** The copy of frontend/dist the backend on `port` serves (scripts/e2e-backend.sh makes it). */
export function distFor(port: number): string {
  return `.e2e-dist-${port}`;
}

/** The data directory of the backend on `port`. */
export function dataFor(port: number): string {
  return `.e2e-data-${port}`;
}
