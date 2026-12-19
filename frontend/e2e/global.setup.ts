/**
 * @file global.setup.ts
 * @description Signs in the demo user once on every e2e backend (one per worker, e2e/ports.ts) and saves each session, so the rest of the suite starts signed in on its worker's backend; the seed user signs in on the first backend, where it lives. The server allows five password sign-ins a minute per address, which a suite that signed in for every test would exceed. Each demo sign-in also visits the main routes once, so each route's chunk is in the browser's cache before a spec times it.
 */
import { test as setup } from "@playwright/test";
import { E2E_WORKERS, SEED_STATE, backendPort, demoStateFor } from "./ports";
import { SEED_USER, TIMEOUTS, login } from "./test-config";

const WARM_ROUTES = ["/drive", "/drive/photos", "/pages", "/tasks", "/whiteboards", "/bases"];

setup("sign in the demo user on every backend and load the main routes", async ({ browser }) => {
  setup.setTimeout(180_000 * E2E_WORKERS);
  for (let index = 0; index < E2E_WORKERS; index += 1) {
    const port = backendPort(index);
    const context = await browser.newContext({ baseURL: `http://localhost:${port}`, storageState: { cookies: [], origins: [] } });
    const page = await context.newPage();
    await login(page);
    await context.storageState({ path: demoStateFor(port) });
    for (const route of WARM_ROUTES) {
      await page.goto(route);
      await page
        .getByRole("navigation", { name: "Views" })
        .first()
        .waitFor({ timeout: TIMEOUTS.login * 4 });
      await page.waitForLoadState("networkidle");
    }
    await context.close();
  }
});

// The seed user owns the workspace the `scale` project measures (a 50,000-item folder and dated photos, when E2E_SEED_SCALE=1) and the ones the photos, memories and albums specs make; it exists on the first backend only.
setup("sign in the seed user on the first backend", async ({ browser }) => {
  const context = await browser.newContext({ baseURL: `http://localhost:${backendPort(0)}`, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await login(page, SEED_USER);
  await context.storageState({ path: SEED_STATE });
  await context.close();
});
