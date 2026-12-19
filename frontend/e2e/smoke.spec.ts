/**
 * @file smoke.spec.ts
 * @description Smoke test: the app loads, shows the sign-in screen, and the backend health endpoint answers through the dev proxy.
 */
import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

test("the app loads and the backend is healthy", async ({ page, request }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /welcome back/i }),
  ).toBeVisible();

  const health = await request.get("/api/health");
  expect(health.ok()).toBe(true);
  expect(await health.json()).toMatchObject({ status: "ok" });
});
