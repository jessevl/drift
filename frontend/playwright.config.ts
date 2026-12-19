/**
 * @file playwright.config.ts
 * @description Playwright config: starts a fresh backend (empty data dir) that serves the production build in frontend/dist, as the container does; no Vite.
 * Ported from planneer@a73f6b2:frontend/playwright.config.ts
 *
 * Screenshot tests (tag @visual) are skipped unless PW_VISUAL=1; `make e2e-visual` runs them in the Playwright Docker image with E2E_EXTERNAL_SERVERS=1 (servers on the host, none started here).
 * `make e2e` builds backend/drift and frontend/dist first (scripts/e2e.sh). Each worker has its own backend with its own data directory (e2e/ports.ts, scripts/e2e-backend.sh), so specs never share a demo user's tasks. The first backend also holds the seed user (`drift seed-drive`), with the 56,000-item scale workspace only when E2E_SEED_SCALE=1 (the `scale` project; scripts/e2e.sh sets it for the heavy pass); the demo user's workspace is not touched. The backend runs with the demo user enabled (DRIFT_DEMO), which the auth tests
 * sign in as; its password must match e2e/test-config.ts. Only Chromium runs.
 */
import { defineConfig, devices } from '@playwright/test';
import { BASE_PORT, E2E_WORKERS, OWN_PORT, SEED_STATE, backendPort, demoStateFor } from './e2e/ports';

// One backend per worker (e2e/ports.ts): E2E_BACKEND_PORT moves the block of ports (parallel runs, a running `make dev`), E2E_WORKERS sizes it. A backend serves the app too, so it is the only port. The seed user (photos, memories, albums, scale) lives on the first backend, so those projects point at it whatever worker they run on.
const demoState = demoStateFor(OWN_PORT);
const firstBackend = `http://localhost:${BASE_PORT}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // `make e2e` passes --retries=1 locally (scripts/e2e.sh); a bare `playwright test` stays at 0 so a single run shows every flake.
  retries: process.env.CI ? 2 : 0,
  // One worker per backend; the heavy and single-spec runs lower E2E_WORKERS so only the backends they use start.
  workers: E2E_WORKERS,
  // The visual pass (scripts/e2e-visual.sh) also writes the HTML report, the way to review a screenshot diff (expected, actual, diff).
  reporter: process.env.PW_VISUAL
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : process.env.CI ? 'github' : 'list',
  // Screenshot tests carry the @visual tag and run only in the Playwright container (`make e2e-visual`), where the script sets PW_VISUAL.
  grepInvert: process.env.PW_VISUAL ? undefined : /@visual/,
  // The clay pictures follow the hour and move: every snapshot hides them (a spec's own stylePath repeats the rule).
  expect: { toHaveScreenshot: { stylePath: './e2e/pictures-hidden.css' } },

  // One baseline set, made in the Playwright Docker image (`make e2e-visual`; scripts/e2e-visual.sh pins it). Nothing is
  // per platform: a host browser renders text a little differently and would never match.
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFilePath}/{arg}{ext}',

  use: {
    baseURL: `http://localhost:${OWN_PORT}`,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },

  // Dependencies are only for what a project needs to exist (sign-in state: `setup`; the demo workspace cleaned: chromium, hygiene,
  // visual). Ordering for its own sake (heavy specs after the snapshots, `scale` last) is NOT a dependency, because Playwright
  // skips every dependent of a failed project, and one snapshot diff once hid ~220 tests. `scripts/e2e.sh` instead runs the
  // heavy projects (uploads, previews, whiteboards, pwa, scale) in their own invocation with --workers=1, which runs them in
  // the order they are listed here. A bare `npx playwright test` runs them side by side; pass --project and --workers=1 for order.
  projects: [
    { name: 'setup', testMatch: /global\.setup\.ts/ },
    {
      name: 'chromium',
      dependencies: ['setup'],
      // E2E_SKIP_FUNCTIONAL=1 (scripts/e2e.sh, second pass) empties this project so the projects behind it can run after a failure in it.
      testIgnore: process.env.E2E_SKIP_FUNCTIONAL ? [/.*/] : [/global\.setup\.ts/, /hygiene\.setup\.ts/, /-visual\.spec\.ts/, /(uploads|downloads|sharing|preview|file-types|search-edit|whiteboards|whiteboard-toolbar)\.spec\.ts/, /scale\.spec\.ts/, /(offline|share-target|installable)\.spec\.ts/, /mp4-chrome\.spec\.ts/, /photos\.spec\.ts/, /(memories|albums)\.spec\.ts/],
      // Tests start signed in; the sign-in tests ask for an empty session.
      use: { ...devices['Desktop Chrome'], storageState: demoState },
    },
    {
      // Big and many-file uploads load the machine and the server, which makes timing-sensitive tests elsewhere flaky:
      // they run alone, last: they leave bytes in the workspace's storage meter (blobs are collected after a day), and the
      // snapshots of the visual project show that meter and "just now" times.
      // One file at a time: downloads.spec checks the workspace's storage meter, which a parallel upload would move.
      name: 'uploads',
      dependencies: ['setup'],
      testMatch: /(uploads|downloads|sharing)\.spec\.ts/,
      fullyParallel: false,
      workers: 1,
      use: { ...devices['Desktop Chrome'], storageState: demoState },
    },
    {
      // The previews upload their fixtures into the demo workspace (the storage meter keeps their bytes for a day), and the PDF
      // test times the first page: so they run after the snapshots and the upload tests, one file, alone.
      name: 'previews',
      dependencies: ['setup'],
      testMatch: /(preview|file-types|search-edit)\.spec\.ts/,
      fullyParallel: false,
      workers: 1,
      use: { ...devices['Desktop Chrome'], storageState: demoState },
    },
    {
      // Boards store thumbnails and pasted images as blobs, which the storage meter in the shell snapshots counts: the
      // whiteboard specs run after the snapshots and the previews, alone, so the meter the snapshots show stays put.
      name: 'whiteboards',
      dependencies: ['setup'],
      testMatch: /(whiteboards|whiteboard-toolbar)\.spec\.ts/,
      fullyParallel: false,
      workers: 2,
      use: { ...devices['Desktop Chrome'], storageState: demoState },
    },
    {
      // Offline files, the share target and installability: they change the demo workspace (a folder marked for
      // offline use, uploads) and take the network away from the page, so they run alone after the previews, on a phone.
      name: 'pwa',
      dependencies: ['setup'],
      testMatch: /(offline|share-target|installable)\.spec\.ts/,
      fullyParallel: false,
      workers: 1,
      timeout: 120_000,
      use: { ...devices['Desktop Chrome'], storageState: demoState, serviceWorkers: 'allow' },
    },
    {
      // The performance and Photos tests use the seeded workspace (a 50,000-item folder, dated photos) of the seed user, so
      // they never touch the demo workspace the snapshots show. They run alone and last: timings need a quiet machine.
      name: 'scale',
      dependencies: ['setup'],
      testMatch: /scale\.spec\.ts/,
      fullyParallel: false,
      workers: 1,
      use: { ...devices['Desktop Chrome'], baseURL: firstBackend, storageState: SEED_STATE },
    },
    {
      // Photos works on a workspace of its own (made by the spec, with dated pictures of different shapes) so the timeline is
      // the same on every run whatever the seeded workspace holds; the seed user is used so the demo user's switcher and
      // snapshots never see it. Serial: the spec shares that workspace.
      name: 'photos',
      dependencies: ['setup'],
      testMatch: /photos\.spec\.ts/,
      fullyParallel: false,
      workers: 1,
      use: { ...devices['Desktop Chrome'], baseURL: firstBackend, storageState: SEED_STATE },
    },
    {
      // Memories and places work on a workspace of their own too (geotagged pictures, a trip, pictures taken today in earlier
      // years), made by the spec; the seed user again, and serial because the spec hides a memory and shares the workspace.
      name: 'memories',
      dependencies: ['setup'],
      testMatch: /(memories|albums)\.spec\.ts/,
      fullyParallel: false,
      workers: 1,
      use: { ...devices['Desktop Chrome'], baseURL: firstBackend, storageState: SEED_STATE },
    },
    {
      // The downloaded Chromium has no H.264; installed Google Chrome does. The spec skips itself when Chrome is missing.
      name: 'chrome',
      dependencies: ['setup'],
      testMatch: /mp4-chrome\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], channel: 'chrome', storageState: demoState },
    },
    {
      // Clears what the functional specs left in the demo workspace root (see hygiene.setup.ts) before the snapshots.
      name: 'hygiene',
      dependencies: ['chromium'],
      testMatch: /hygiene\.setup\.ts/,
      use: { ...devices['Desktop Chrome'], storageState: demoState },
    },
    {
      // Snapshots and axe scans run once the tests that change the demo workspace are done, one file at a time:
      // a spec that seeds its own items (tasks-visual) would otherwise show up in another spec's pane counts.
      name: 'visual',
      dependencies: ['hygiene'],
      fullyParallel: false,
      workers: 1,
      testMatch: /-visual\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], storageState: demoState },
    },
  ],

  // scripts/e2e-visual.sh starts the backend on the host itself and the browser in the container only reaches it.
  // The first backend seeds the seed user (the big workspace only when E2E_SEED_SCALE=1, which scripts/e2e.sh sets for the pass with `scale`); the others have the demo user only.
  webServer: process.env.E2E_EXTERNAL_SERVERS ? undefined : Array.from({ length: E2E_WORKERS }, (_, index) => ({
    command: `../scripts/e2e-backend.sh ${backendPort(index)} ${index === 0 ? (process.env.E2E_SEED_SCALE ? 'scale' : 'small') : 'none'}`,
    url: `http://localhost:${backendPort(index)}/api/health`,
    reuseExistingServer: false,
    timeout: 300_000,
  })),
});
