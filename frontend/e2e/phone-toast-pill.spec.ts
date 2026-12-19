/**
 * @file phone-toast-pill.spec.ts
 * @description End-to-end tests of the phone shell at 390x844: a toast's Undo and Dismiss are real 44 px buttons, the files selection pill fits the window with its Delete reachable, and an offline pill appears under the header with the list resting clear of it, counts the changes waiting and says "Synced" after reconnecting.
 *
 * Makes its own "E2E-PP ..." folders and removes them afterwards.
 */
import { devices, expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem } from "./page-helpers";

const { defaultBrowserType: _browser, ...IPHONE } = devices["iPhone 13"];
void _browser;
test.use({ ...IPHONE, viewport: { width: 390, height: 844 } });

const PREFIX = "E2E-PP ";

/** A long press through the browser's touch input selects the row. */
async function longPress(page: Page, name: string) {
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.navigation });
  const box = await row.boundingBox();
  if (!box) throw new Error("row has no box");
  const cdp = await page.context().newCDPSession(page);
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await page.waitForTimeout(900);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test("a toast's Undo and Dismiss are 44 px buttons, and the pill fits the window", async ({ page }) => {
  await openSignedIn(page, "/drive");
  await createItem(page, { type: "folder", name: `${PREFIX}Toast` });
  await longPress(page, `${PREFIX}Toast`);
  const pill = page.getByTestId("selection-pill");
  const pillBox = await pill.boundingBox();
  expect(pillBox && pillBox.x >= 0 && pillBox.x + pillBox.width <= 390).toBe(true);
  await pill.getByRole("button", { name: /^Delete/ }).click();
  const toast = page.getByTestId("toast");
  await expect(toast).toBeVisible();
  for (const name of ["Undo", "Dismiss"]) {
    const box = await toast.getByRole("button", { name }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  }
  await toast.getByRole("button", { name: "Undo" }).click();
  await cleanUp(page, PREFIX);
});

test("offline: a calm pill under the header that the list rests clear of, then Synced", async ({ page, context }) => {
  await openSignedIn(page, "/drive");
  await createItem(page, { type: "folder", name: `${PREFIX}Offline` });
  const row = page.getByRole("row").filter({ hasText: `${PREFIX}Offline` });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.navigation });
  await context.setOffline(true);
  const pill = page.getByTestId("phone-offline-pill");
  await expect(pill).toHaveText("Offline");
  // The pill is part of the chrome the inset measures (34 px and an 8 px gap), so the list's first row rests below it.
  const pillBox = await pill.boundingBox();
  await expect.poll(async () => (await page.getByRole("row").first().boundingBox())?.y ?? 0).toBeGreaterThanOrEqual((pillBox?.y ?? 0) + (pillBox?.height ?? 0));
  await longPress(page, `${PREFIX}Offline`);
  await page.getByTestId("selection-pill").getByRole("button", { name: /^Delete/ }).click();
  await expect(pill).toHaveText("Offline · 1 change waiting");
  await context.setOffline(false);
  await expect(pill).toHaveText("Synced", { timeout: TIMEOUTS.navigation });
  await expect(pill).toHaveCount(0, { timeout: TIMEOUTS.navigation });
  await cleanUp(page, PREFIX);
});
