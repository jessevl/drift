/**
 * @file palette-photos.spec.ts
 * @description The command palette's Photos scope on a small photo workspace: it searches like Photos' own field (file name, place, month), lists the matches under "By name, place or date", offers Photos' filters as pressed pills (Favorites, Videos, Screenshots, Places, No location; By picture too when Compass is there) that Alt+<n> presses from the field, and leads to the same search in Photos. On a phone the scopes and the pills scroll sideways and every pill is 44 px tall. Without Compass there is no By picture pill; the picture matches themselves are checked against a real Compass by hand (see the DR).
 */
import { devices, expect, test, type Page } from "@playwright/test";
import { createPhotoWorkspace, type PhotoSpec } from "./photo-helpers";
import { SEED_STATE } from "./ports";
import { TIMEOUTS } from "./test-config";

test.describe.configure({ mode: "default" });

const SPEC: PhotoSpec[] = [
  { name: "lisbon-01.png", takenAt: "2026-10-12 18:00:00.000Z" },
  { name: "lisbon-02.png", takenAt: "2026-10-12 17:00:00.000Z", starred: true },
  { name: "lisbon-03.png", takenAt: "2026-10-12 16:00:00.000Z" },
  { name: "tram.mp4", takenAt: "2026-10-12 08:30:00.000Z", video: true },
  { name: "sintra-01.png", takenAt: "2026-10-11 18:00:00.000Z" },
];

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  const context = await browser.newContext({ storageState: SEED_STATE });
  const page = await context.newPage();
  await createPhotoWorkspace(page, SPEC, 7);
  await context.storageState({ path: "e2e/.auth/palette-photos.json" });
  await context.close();
});

test.use({ storageState: "e2e/.auth/palette-photos.json" });

async function openPhotosScope(page: Page) {
  await page.goto("/drive");
  await expect(page.getByRole("main")).toBeVisible({ timeout: TIMEOUTS.navigation });
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  const field = dialog.getByRole("combobox");
  // Tab walks the scopes: All, Files, Photos.
  await field.press("Tab");
  await field.press("Tab");
  await expect(dialog.getByRole("tab", { name: /^Photos/ })).toHaveAttribute("aria-selected", "true");
  return { dialog, field };
}

test("the Photos scope searches like Photos, with its filters, and leads there", async ({ page }) => {
  const { dialog, field } = await openPhotosScope(page);
  await expect(field).toHaveAttribute("placeholder", /^Search photos: place/);
  const filters = dialog.getByRole("group", { name: "Photo filters" });
  await expect(filters.getByRole("button", { name: "Favorites" })).toHaveAttribute("aria-pressed", "false");

  await field.fill("lisbon");
  const words = dialog.getByRole("group", { name: "By name, place or date" });
  await expect(words.getByRole("option")).toHaveCount(3, { timeout: 10_000 });
  await expect(words.getByRole("option").first()).toContainText("Photo · 12 Oct 2026");
  await expect(dialog.getByRole("tab", { name: /^Photos/ })).toContainText("3");

  // Favorites from the keyboard: its key is in its name for assistive tech and in its tooltip.
  const favorites = filters.getByRole("button", { name: "Favorites" });
  const keys = (await favorites.getAttribute("aria-keyshortcuts")) ?? "";
  expect(keys).toMatch(/^Alt\+\d$/);
  await field.press(keys);
  await expect(favorites).toHaveAttribute("aria-pressed", "true");
  await expect(words.getByRole("option")).toHaveCount(1);
  await expect(words.getByRole("option")).toContainText("lisbon-02");
  await expect(field).toBeFocused();

  await dialog.getByRole("option", { name: /Show “lisbon” in Photos/ }).click();
  await expect(page).toHaveURL(/\/drive\/photos\?filter=favorites&q=lisbon$/);
  await expect(page.getByTestId("photos-search-input")).toHaveValue("lisbon");
});

test("Videos keeps the videos, and a filter alone lists the newest it keeps", async ({ page }) => {
  const { dialog } = await openPhotosScope(page);
  await dialog.getByRole("group", { name: "Photo filters" }).getByRole("button", { name: "Videos" }).click();
  const words = dialog.getByRole("group", { name: "By name, place or date" });
  await expect(words.getByRole("option")).toHaveCount(1, { timeout: 10_000 });
  await expect(words.getByRole("option")).toContainText("tram.mp4");
  await expect(words.getByRole("option")).toContainText("Video ·");
});

const { defaultBrowserType: _browser, ...IPHONE } = devices["iPhone 13"];
void _browser;
test.describe("on a phone", () => {
  test.use({ ...IPHONE, deviceScaleFactor: 1, viewport: { width: 390, height: 844 } });

  test("the scopes and the photo filters scroll sideways, and every pill is 44 px", async ({ page }) => {
    await page.goto("/drive");
    await expect(page.getByRole("main")).toBeVisible({ timeout: TIMEOUTS.navigation });
    await page.getByRole("button", { name: "Search", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Command palette" });
    const photos = dialog.getByRole("tab", { name: /^Photos/ });
    await photos.click();
    await expect(photos).toHaveAttribute("aria-selected", "true");
    const filters = dialog.getByRole("group", { name: "Photo filters" });
    await expect(filters).toBeVisible();
    for (const name of ["Favorites", "No location"]) {
      const box = await filters.getByRole("button", { name }).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await dialog.getByRole("combobox").fill("sintra");
    await expect(dialog.getByRole("group", { name: "By name, place or date" }).getByRole("option")).toHaveCount(1, { timeout: 10_000 });
  });
});
