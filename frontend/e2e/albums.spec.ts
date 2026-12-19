/**
 * @file albums.spec.ts
 * @description End-to-end tests of albums on a workspace of their own (eight pictures, two of them favourites): make a manual album from the timeline's selection pill with two photos, find it in the Albums tab with its count, remove one photo from the album view with the timeline's selection pill (its Favorite toast says Favorites; the photo stays in the timeline), make a smart album with the rule "starred" and watch it fill, an axe scan of the Albums page and an album, and a snapshot of the Albums grid.
 */
import { dragTo } from "./drag-helpers";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  createPhotoWorkspace,
  openPhotos,
  pickFilter,
  type PhotoSpec,
} from "./photo-helpers";
import { SEED_STATE } from "./ports";
import { pickOption } from './select-helpers';

test.describe.configure({ mode: "default" });

function albumSpec(): PhotoSpec[] {
  return Array.from({ length: 8 }, (_, i) => ({
    name: `shot-${i + 1}.png`,
    takenAt: `2026-09-${String(20 - i).padStart(2, "0")} 10:00:00.000Z`,
    starred: i === 1 || i === 4,
    camera: true,
  }));
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext({
    storageState: SEED_STATE,
  });
  const page = await context.newPage();
  await createPhotoWorkspace(page, albumSpec(), 1 + Math.floor(Math.random() * 1e9));
  await context.storageState({ path: "e2e/.auth/albums.json" });
  await context.close();
});

test.use({
  storageState: "e2e/.auth/albums.json",
  viewport: { width: 1440, height: 940 },
});

const openAlbums = async (page: Page) => {
  await page.goto("/drive/photos/albums");
  await expect(page.getByTestId("albums-page")).toBeVisible();
};

test("selecting photos and choosing Add to album makes an album and lists it with its count", async ({
  page,
}) => {
  await openPhotos(page);
  await page.getByRole("button", { name: /^Select shot-1\.png/ }).click();
  await page.getByRole("button", { name: /^Select shot-3\.png/ }).click();
  await page.getByRole("button", { name: "Add to album" }).click();
  const picker = page.getByRole("dialog", { name: "Add to album" });
  await expect(picker).toBeVisible();
  await picker.getByLabel("Search albums").fill("Trip");
  await picker.getByRole("button", { name: "New album “Trip”" }).click();
  await expect(page.getByText("Added 2 photos to Trip")).toBeVisible();

  await page.getByRole("tree", { name: "Photo views" }).getByRole("treeitem", { name: /Albums/ }).click();
  await expect(page).toHaveURL(/\/drive\/photos\/albums$/);
  await expect(
    page.getByRole("link", { name: "Trip, 2 photos" }),
  ).toBeVisible();
  // The pane's album row carries the same count.
  await expect(
    page.getByRole("tree", { name: "Recent albums" }).getByRole("treeitem", { name: /Trip/ }),
  ).toContainText("2", { timeout: 10_000 });
});

test("an album shows its photos; removing one leaves it in the timeline", async ({
  page,
}) => {
  await openAlbums(page);
  await page.getByRole("link", { name: "Trip, 2 photos" }).click();
  await expect(page.getByTestId("album-view")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Trip" })).toBeVisible();
  await expect(page.getByTestId("photo-tile")).toHaveCount(2);
  // The breadcrumb names the album (the docked pane's heading names Photos), and the status line counts the album's photos.
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(crumbs).toContainText("Trip");
  await expect(crumbs).not.toContainText("Photos");
  await expect(page.getByLabel("Status")).toContainText("2 photos");

  await page.getByRole("button", { name: /^Select shot-1\.png/ }).click();
  // The timeline's pill, with the album's own actions before Delete.
  const pill = page.getByTestId("selection-pill");
  await expect(pill.getByRole("status", { name: "1 selected" })).toBeVisible();
  for (const name of ["Favorite", "Add to album", "Download", "Use as cover", "Remove from album", "Delete"]) await expect(pill.getByRole("button", { name })).toBeVisible();
  await pill.getByRole("button", { name: "Favorite" }).click();
  await expect(page.getByText("Added “shot-1.png” to Favorites")).toBeVisible();
  await pill.getByRole("button", { name: "Unfavorite" }).click();
  await expect(page.getByText("Removed “shot-1.png” from Favorites")).toBeVisible();
  await page.getByRole("button", { name: "Remove from album" }).click();
  await expect(page.getByText(/Removed 1 photo from Trip/)).toBeVisible();
  await expect(page.getByTestId("photo-tile")).toHaveCount(1);

  await openPhotos(page);
  await expect(
    page.getByRole("button", { name: /^Select shot-1\.png/ }),
  ).toBeAttached();
});

test("a smart album with the rule starred fills itself", async ({ page }) => {
  await openAlbums(page);
  await page.getByRole("button", { name: "More kinds of album" }).click();
  await page.getByRole("menuitem", { name: "Smart album" }).click();
  const dialog = page.getByRole("dialog", { name: "New album" });
  // The kinds are fixed to Photos; the place is Photos > Albums until it is changed.
  await expect(dialog.getByRole("button", { name: "Photos", pressed: true })).toBeDisabled();
  await expect(dialog).toContainText("Photos \u203A Albums");
  await pickOption(dialog.getByLabel("+ Add rule", { exact: true }), { label: "Starred" });
  await expect(dialog.getByTestId("smart-rule")).toHaveCount(1);
  await expect(dialog.getByRole("status").filter({ hasText: "2 matches" })).toBeVisible({ timeout: 15_000 });
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.getByTestId("album-view")).toBeVisible();
  await expect(page.getByTestId("photo-tile")).toHaveCount(2, { timeout: 15_000 });
  await expect(page.getByTestId("album-subtitle")).toContainText("Smart album");
});

test("axe finds nothing on the Albums page or an album", async ({ page }) => {
  await openAlbums(page);
  await expect(page.getByTestId("album-card").first()).toBeVisible();
  let results = await new AxeBuilder({ page })
    .include('[data-testid="albums-page"]')
    .analyze();
  expect(
    results.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    ),
  ).toEqual([]);
  await page.getByRole("link", { name: /^Trip, / }).click();
  await expect(page.getByTestId("album-view")).toBeVisible();
  results = await new AxeBuilder({ page })
    .include('[data-testid="album-view"]')
    .analyze();
  expect(
    results.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    ),
  ).toEqual([]);
});

// Makes its own album: the visual pass runs only the @visual tests, so the albums the tests above leave behind do not exist.
test("snapshot: the Albums grid", { tag: '@visual' }, async ({ page }) => {
  await openPhotos(page);
  await page.getByRole("button", { name: /^Select shot-1\.png/ }).click();
  await page.getByRole("button", { name: /^Select shot-3\.png/ }).click();
  await page.getByRole("button", { name: "Add to album" }).click();
  const picker = page.getByRole("dialog", { name: "Add to album" });
  await picker.getByLabel("Search albums").fill("Trip");
  await picker.getByRole("button", { name: "New album “Trip”" }).click();
  await expect(page.getByText("Added 2 photos to Trip")).toBeVisible();
  await openAlbums(page);
  const cards = page.getByTestId("album-card");
  await expect(cards).toHaveCount(1);
  await expect(
    cards.first().locator('[data-testid="thumb"][data-ready="true"]'),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await expect(page.getByTestId("albums-page")).toHaveScreenshot("albums-grid.png", {
    maxDiffPixels: 400,
    animations: "disabled",
    mask: [page.getByLabel("Status")],
  });
});

test("dragging a photo from the timeline onto an album row in the pane adds it, and Undo takes it out", async ({
  page,
}) => {
  await openPhotos(page);
  const pane = page.getByRole("tree", { name: "Recent albums" });
  const row = pane.getByRole("treeitem", { name: "Trip" });
  await expect(row).toBeVisible();
  await dragTo(page, page.locator("[data-photo-id]", { has: page.getByRole("link", { name: "shot-5.png" }) }), row);
  await expect(page.getByText("Added 1 photo to Trip")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await openAlbums(page);
  // Trip holds the one photo left by the removal test above; Undo takes the dragged photo out again.
  await expect(page.getByRole("link", { name: "Trip, 1 photo" })).toBeVisible();
});

test("Add to album works from Quick Look, and the info drawer lists the album", async ({
  page,
}) => {
  await openPhotos(page);
  // The picker lists the albums the app has loaded: wait until the pane shows Trip.
  await expect(page.getByRole("tree", { name: "Recent albums" }).getByRole("treeitem", { name: "Trip" })).toBeVisible();
  await page.getByRole("link", { name: "shot-6.png" }).click();
  const header = page.getByRole("toolbar", { name: "Quick Look tools" });
  await header.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Add to album" }).click();
  const picker = page.getByRole("dialog", { name: "Add to album" });
  await picker.getByRole("button", { name: "Trip" }).click();
  await expect(page.getByText("Added 1 photo to Trip")).toBeVisible();
  await header.getByRole("button", { name: "Info" }).click();
  await expect(page.getByTestId("quicklook-in-albums")).toContainText("Trip");
});

test("the item context menu offers Album (add to album) for photos", async ({ page }) => {
  await page.goto("/drive");
  // Photos lives in the root folder named Photos: open it to reach the pictures.
  await page.getByText("Photos", { exact: true }).first().dblclick();
  const photo = page.getByText("shot-7.png").first();
  await expect(photo).toBeVisible({ timeout: 15_000 });
  await photo.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Album", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Add to album" })).toBeVisible();
  await page.keyboard.press("Escape");
});

test("Save as smart album keeps a timeline filter as an album that fills itself", async ({
  page,
}) => {
  await openPhotos(page);
  await pickFilter(page, "Favorites");
  await page
    .locator("[data-docked-bar]")
    .getByRole("toolbar", { name: "Tools" })
    .getByRole("button", { name: "More" })
    .click();
  await page.getByRole("menuitem", { name: "Save as smart album" }).click();
  await page.getByRole("dialog", { name: "New album" }).getByRole("button", { name: "Create" }).click();
  await expect(page.getByTestId("album-view")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Favorites" })).toBeVisible();
  await expect(page.getByTestId("album-subtitle")).toContainText("Smart album");
  await expect(page.getByTestId("photo-tile")).toHaveCount(2, { timeout: 15_000 });
});

test("Photos search finds an album by name and a tap opens it", async ({ page }) => {
  await page.goto("/drive/photos?q=trips");
  const pill = page.getByTestId("photos-search-album").filter({ hasText: "Trip" });
  await expect(pill).toBeVisible();
  await expect(pill).toContainText("photos");
  await pill.click();
  await expect(page.getByTestId("album-view")).toBeVisible();
});

test("on a phone the album's title has its own line and the labelled controls sit below it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openAlbums(page);
  await page.getByTestId("album-card").filter({ hasText: "Trip" }).click();
  await expect(page.getByTestId("album-view")).toBeVisible();
  const title = page.locator("#stage-title");
  await expect(title).toHaveText("Trip");
  const box = await title.boundingBox();
  const controls = await page.getByTestId("album-controls").boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(150);
  expect(await title.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  expect(controls?.y ?? 0).toBeGreaterThan((box?.y ?? 0) + (box?.height ?? 0));
  for (const name of ["Share", "Show on map"]) {
    const size = await page.getByRole("link", { name }).or(page.getByRole("button", { name })).first().boundingBox();
    expect(size?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(size?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  // Labelled pills, not bare icons.
  for (const word of ["Sort", "Map", "Share", "Download"]) await expect(page.getByTestId("album-controls")).toContainText(word);
});
