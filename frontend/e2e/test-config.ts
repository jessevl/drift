/**
 * @file test-config.ts
 * @description Shared settings for the end-to-end tests: the demo user the test backend creates, timeouts, and a login helper.
 * Ported from planneer@a73f6b2:frontend/e2e/test-config.ts
 *
 * playwright.config.ts starts the backend with DRIFT_DEMO=1 and this password, so the demo user (with starter
 * content) exists on every run. Override both with E2E_TEST_EMAIL / E2E_TEST_PASSWORD when pointing the tests elsewhere.
 */
import { expect, type Page } from "@playwright/test";

export const TEST_USER = {
  email: process.env.E2E_TEST_EMAIL ?? "demo@drift.example",
  password: process.env.E2E_TEST_PASSWORD ?? "drift-e2e-demo",
};

/** The user `drift seed-drive` creates for the performance tests; playwright.config.ts gives it this password. */
export const SEED_USER = {
  email: "seed@drift.local",
  password: process.env.E2E_SEED_PASSWORD ?? "drift-e2e-seed",
};

export const TIMEOUTS = {
  login: 15_000,
  navigation: 10_000,
};

/** Signs in through the form and waits for the app shell (the rail's views). */
export async function login(
  page: Page,
  user: { email: string; password: string } = TEST_USER,
): Promise<void> {
  await page.goto("/");
  await page.getByLabel(/email address/i).fill(user.email);
  await page.getByLabel(/^password$/i).fill(user.password);
  await page.getByRole("button", { name: /^sign in$/i }).click();
  await expect(
    page.getByRole("navigation", { name: "Views" }).first(),
  ).toBeVisible({ timeout: TIMEOUTS.login });
}

/** Opens the app with the saved session (see global.setup.ts) and waits for the shell. */
export async function openSignedIn(page: Page, path = "/"): Promise<void> {
  await page.goto(path);
  await expect(
    page.getByRole("navigation", { name: "Views" }).first(),
  ).toBeVisible({ timeout: TIMEOUTS.login });
}

/** Opens Settings with the gear at the foot of the rail: a page on the stage, at Appearance, with the sections in the pane (who is signed in and Sign out are in Settings, Account). */
export async function openSettingsPage(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Settings", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();
}

/** Opens a section of Settings from the pane and waits for its page. */
export async function openSettingsSection(page: Page, section: string): Promise<void> {
  await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: section, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: section })).toBeVisible();
}
