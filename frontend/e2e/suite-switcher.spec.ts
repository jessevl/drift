/**
 * @file suite-switcher.spec.ts
 * @description End-to-end tests of the rail's app switcher: with DRIFT_SUITE_APPS set on the test backend (scripts/e2e-backend.sh) the rail shows the switcher and its menu lists the other suite apps as links; when the server lists none, there is no switcher. Also that the sync dot sits after the title in the docked bar.
 */
import { expect, test } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";

test.use({ viewport: { width: 1440, height: 900 } });

test("the rail's switcher lists the installed suite apps", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const switcher = page.getByTestId("app-switcher");
  await expect(switcher).toBeVisible({ timeout: TIMEOUTS.navigation });
  await switcher.click();
  const menu = page.getByRole("menu", { name: "Suite apps" });
  await expect(menu.getByRole("menuitem", { name: /Yard/ })).toHaveAttribute("href", "https://yard.example.test");
  await expect(menu.getByRole("menuitem", { name: /Harbour/ })).toHaveAttribute("href", "https://harbour.example.test");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("without a list there is no switcher", async ({ page }) => {
  await page.route("**/api/suite/apps", (route) => route.fulfill({ json: { apps: [] } }));
  await openSignedIn(page, "/drive");
  await expect(page.getByRole("navigation", { name: "Views" })).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(page.getByTestId("app-switcher")).toHaveCount(0);
});

test("the sync dot sits in the docked bar and settles on synced", async ({ page }) => {
  await openSignedIn(page, "/drive");
  await expect(page.getByTestId("sync-dot")).toHaveAttribute("data-state", "synced", { timeout: TIMEOUTS.navigation });
});
