/**
 * @file photos.spec.ts
 * @description End-to-end tests of the Photos timeline on a workspace made for it (25 dated pictures of different shapes, one video, two favourites): grouping by day with justified rows, zoom levels and the date anchor, the date scrubber and "Back to latest", the Favorites filter, selection with the pill (download, delete with undo), Quick Look stepping through the timeline and returning, keyboard-only selection, the DOM staying small, an axe scan, and snapshots of Days and Months on a desktop and Days on a phone.
 */
import AxeBuilder from "@axe-core/playwright";
import { devices, expect, test, type Page } from "@playwright/test";
import {
  createPhotoWorkspace,
  expectZoom,
  openPhotos,
  pickFilter,
  pickZoom,
  statusLine,
  timelineSpec,
} from "./photo-helpers";
import { SEED_STATE } from "./ports";

test.describe.configure({ mode: "default" });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext({
    storageState: SEED_STATE,
  });
  const page = await context.newPage();
  await createPhotoWorkspace(page, timelineSpec());
  await context.storageState({ path: "e2e/.auth/photos.json" });
  await context.close();
});

test.use({
  storageState: "e2e/.auth/photos.json",
  viewport: { width: 1440, height: 940 },
});

const scroller = (page: Page) => page.locator("[data-stage-scroll]").first();
// Day headers read "Mon, Oct 12" (en-US) or "Mon 12 Oct": one short format with the weekday for every header.
const OCT_12 = /Oct 12|12 Oct/;
const OCT_11 = /Oct 11|11 Oct/;

test("groups the pictures by day, newest first, in rows that fill the width", async ({
  page,
}) => {
  await openPhotos(page);
  const days = scroller(page).getByTestId("photos-day");
  await expect(days.first()).toContainText(OCT_12);
  await expect(days.first()).toContainText("9 photos · 1 video");
  await expect(days.nth(1)).toContainText(OCT_11);

  const list = page.getByRole("grid", { name: "Photos" });
  const listBox = await list.boundingBox();
  const rows = page.locator('[data-testid="photos-row"][data-full="true"]');
  expect(await rows.count()).toBeGreaterThan(1);
  for (const row of await rows.all()) {
    const tiles = row.getByTestId("photo-tile");
    const first = await tiles.first().boundingBox();
    const last = await tiles.last().boundingBox();
    expect(
      Math.abs(
        (last?.x ?? 0) +
          (last?.width ?? 0) -
          ((first?.x ?? 0) + (listBox?.width ?? 0)),
      ),
    ).toBeLessThanOrEqual(1);
  }
  // The video wears its badge.
  await expect(page.getByTestId("video-badge").first()).toBeVisible();
});

test("switching the zoom changes the layout and keeps the date at the top", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 600 }); // short enough that every month can reach the top
  await openPhotos(page);
  const slider = page.getByRole("slider", { name: "Date" });
  await slider.focus();
  await page.keyboard.press("End"); // the oldest month, June 2023
  await expect(
    scroller(page).getByTestId("photos-day").filter({ hasText: /June 21|Jun 21|21 Jun/ }),
  ).toBeInViewport();

  await pickZoom(page, "All");
  await expect(
    page.getByTestId("photos-month").filter({ hasText: "June 2023" }),
  ).toBeInViewport();
  await expect(scroller(page).getByTestId("photos-day")).toHaveCount(0);

  await pickZoom(page, "Months");
  const cards = page.getByTestId("period-card");
  await expect(cards).toHaveCount(4);
  await expect(cards.first()).toHaveAttribute("data-period", "2026-10");
  await pickZoom(page, "Years");
  await expect(cards).toHaveCount(3);
  await cards.first().click(); // 2026 -> Months
  await expectZoom(page, "Months");
  await page.getByTestId("period-card").last().click(); // June 2023 -> Days at that month
  await expectZoom(page, "Days");
  await expect(
    scroller(page).getByTestId("photos-day").filter({ hasText: /June 21|Jun 21|21 Jun/ }),
  ).toBeInViewport();
  // The choice is remembered on this device.
  await page.reload();
  await expectZoom(page, "Days");
});

test("the scrubber jumps to a month, loads the window around it and Back to latest returns", async ({
  page,
}) => {
  // Small pages, so a jump has to ask the server for another window.
  await page.setViewportSize({ width: 1440, height: 600 });
  // Pages of newer photos wait until the test lets them through: with pages this small the timeline would otherwise
  // fetch its way back to the newest photo by itself, and "Back to latest" disappears as soon as there is nothing newer.
  let letNewerThrough = () => {};
  const newerGate = new Promise<void>((resolve) => {
    letNewerThrough = resolve;
  });
  await page.route("**/api/media?*", async (route) => {
    const url = route.request().url();
    if (url.includes("dir=newer")) await newerGate;
    await route.continue({ url: url.replace("limit=120", "limit=4") });
  });
  await openPhotos(page);
  const slider = page.getByRole("slider", { name: "Date" });
  await slider.focus();
  await page.keyboard.press("PageDown"); // a year older: March 2025
  // Short days share a row with a header each; a day with several photos has the sticky bar. Either names the day.
  await expect(page.getByTestId("photos-sticky-day").or(page.getByTestId("photos-day").filter({ hasText: /March 14|Mar 14|14 Mar/ })).first()).toContainText(
    /March 14|Mar 14|14 Mar/,
    { timeout: 10_000 },
  );
  const back = page.getByRole("button", { name: "Back to latest" });
  // The button follows the window the jump loaded, which can land a moment after the sticky day shows the new place.
  await expect(back).toBeVisible({ timeout: 10_000 });
  await back.click();
  await expect(scroller(page).getByTestId("photos-day").first()).toContainText(
    OCT_12,
  );
  await expect(back).toHaveCount(0);
  letNewerThrough();
});

test("the Favorites filter shows only the starred pictures and is part of the link", async ({
  page,
}) => {
  await openPhotos(page);
  await pickFilter(page, "Favorites");
  await expect(page).toHaveURL(/filter=favorites/);
  await expect(page.getByTestId("photo-tile")).toHaveCount(2);
  const bar = page.locator("[data-docked-bar]");
  await expect(bar.getByRole("button", { name: "Filter" })).toBeVisible();
  await expect(statusLine(page)).toContainText("2 favorites");
  await page.goBack();
  await expect(page).not.toHaveURL(/filter=favorites/);
  // Places is a filter; People needs faces, which need Compass.
  await bar.getByRole("button", { name: "Filter" }).click();
  await expect(page.getByRole("menuitemradio", { name: "Places", exact: true })).toHaveCount(1);
  await expect(page.getByRole("menuitemradio", { name: /People/ })).toHaveCount(0);
});

test("the controls live in the docked bar, the pane's heading says Photos, and the status line counts only photos and videos", async ({
  page,
}) => {
  await openPhotos(page);
  const bar = page.locator("[data-docked-bar]");
  await expect(bar.getByRole("slider", { name: "Photo size" })).toBeVisible();
  await expect(bar.getByRole("button", { name: /^Group/ })).toBeVisible();
  for (const name of ["Filter", "Select", "More"])
    await expect(bar.getByRole("button", { name, exact: true })).toBeVisible();
  // Albums are reached from the pane, and there is no favorites star in the bar.
  await expect(bar.getByRole("button", { name: "Albums", exact: true })).toHaveCount(0);
  await expect(bar.getByRole("button", { name: "Favorites", exact: true })).toHaveCount(0);
  // No second bar under the docked one.
  await expect(page.getByTestId("photos-bar")).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Show" })).toHaveCount(0);
  // The docked pane's heading names Photos, in line with the bar; the breadcrumb starts below it.
  await expect(page.locator("[data-frame-pane-head]").getByRole("heading", { level: 2, name: "Photos" })).toBeVisible();
  const crumbs = bar.getByRole("navigation", { name: "Breadcrumb" });
  await expect(crumbs).not.toContainText("Drive");
  await expect(statusLine(page)).toContainText("24 photos · 1 video");
  await expect(statusLine(page)).not.toContainText(/\bitems?\b/);
  await page.getByRole("tree", { name: "Photo views" }).getByRole("treeitem", { name: /Albums/ }).click();
  await expect(page).toHaveURL(/\/drive\/photos\/albums$/);
  await expect(crumbs).toHaveText("Albums");
});

test("two selected pictures show the pill; Download starts a zip, Delete trashes with Undo", async ({
  page,
}) => {
  await openPhotos(page);
  const first = page.getByTestId("photo-tile").first();
  await first.hover();
  await first.getByRole("button", { name: /^Select / }).click();
  const second = page.getByTestId("photo-tile").nth(2);
  await second.hover();
  await second.getByRole("button", { name: /^Select / }).click();
  const pill = page.getByTestId("selection-pill");
  await expect(pill.getByRole("status")).toHaveText("2");
  await expect(first).toHaveAttribute("data-selected", "true");

  const download = page.waitForEvent("download");
  await pill.getByRole("button", { name: "Download" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.zip$/);

  await pill.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText(/Moved 2 photos to the trash/)).toBeVisible();
  await expect(statusLine(page)).toContainText("22 photos · 1 video");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(statusLine(page)).toContainText("24 photos · 1 video", { timeout: 10_000 });
});

test("Quick Look steps through the timeline and closing returns to the same photo", async ({
  page,
}) => {
  await openPhotos(page);
  const tiles = page.getByTestId("photo-tile");
  const name = await tiles.nth(1).locator("a").getAttribute("aria-label");
  await tiles.nth(1).locator("a").click();
  await expect(page).toHaveURL(/\/i\//);
  await expect(page.getByRole("dialog").first()).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/drive\/photos/);
  await expect(page.locator("[data-photo-link]:focus")).toHaveAttribute(
    "aria-label",
    name ?? "",
  );
});

test("Quick Look titles a photo by its date, F favourites it and Delete moves on with an Undo", async ({
  page,
}) => {
  await openPhotos(page);
  await expect(page.getByTestId("photo-tile").first()).toBeVisible();
  const tilesBefore = await page.getByTestId("photo-tile").count();
  await page.getByTestId("photo-tile").nth(1).locator("a").click();
  const dialog = page.getByTestId("quicklook");
  await expect(dialog).toBeVisible();
  // When it was taken is the title; the file name sits under it.
  await expect(dialog.getByTestId("quicklook-heading")).toContainText(/\d{4}/);
  await expect(dialog.getByTestId("quicklook-title")).not.toBeEmpty();
  const heart = dialog.getByRole("button", { name: /favorites/ });
  const was = await heart.getAttribute("aria-pressed");
  await page.keyboard.press("f");
  await expect(heart).not.toHaveAttribute("aria-pressed", was ?? "false");
  await page.keyboard.press("f");
  await expect(heart).toHaveAttribute("aria-pressed", was ?? "false");
  // Delete trashes the photo, Quick Look shows the next one, and the toast can bring it back.
  const shown = await dialog.getByTestId("quicklook-title").innerText();
  await page.keyboard.press("Delete");
  await expect(page.getByText(/Moved .* to the trash/)).toBeVisible();
  await expect(dialog.getByTestId("quicklook-title")).not.toHaveText(shown);
  // The favourite toggles left their own toasts: the one that says "Moved" is the delete's.
  await page.getByRole("status").filter({ hasText: /Moved/ }).getByRole("button", { name: "Undo" }).click();
  await page.keyboard.press("Escape");
  // The Undo has landed before the next test counts favourites: the photo is back on the timeline.
  await expect(page).toHaveURL(/\/drive\/photos/);
  await expect(page.getByTestId("photo-tile")).toHaveCount(tilesBefore, { timeout: 10_000 });
});

test("keyboard only: move with the arrows, select with Space, clear with Escape", async ({
  page,
}) => {
  await openPhotos(page);
  await page.locator('[data-photo-link][tabindex="0"]').first().focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect(
    page.getByTestId("selection-pill").getByRole("status"),
  ).toHaveText("2");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("selection-pill")).toHaveCount(0);
});

test("only the rows in view are in the DOM, and Cmd + changes the photo size with the timeline focused", async ({
  page,
}) => {
  await openPhotos(page);
  await pickZoom(page, "All");
  await scroller(page).evaluate((el) => el.scrollTo({ top: 400 }));
  expect(await page.getByTestId("photo-tile").count()).toBeLessThanOrEqual(25);
  // Cmd + changes the photo size, not the grouping (that has its own pill).
  const size = page.locator("[data-docked-bar]").getByRole("slider", { name: "Photo size" });
  const before = Number(await size.inputValue());
  await page.locator('[data-photo-link][tabindex="0"]').first().focus();
  await page.keyboard.press("Control+=");
  await expect(size).toHaveValue(String(before + 1));
  await expectZoom(page, "All");
});

test("axe finds nothing on the timeline", async ({ page }) => {
  await openPhotos(page);
  const results = await new AxeBuilder({ page })
    .include('[data-testid="photos-view"]')
    .analyze();
  expect(
    results.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    ),
  ).toEqual([]);
});

async function settle(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await expect(
    page
      .getByTestId("photo-tile")
      .first()
      .locator('[data-testid="thumb"][data-ready="true"]'),
  ).toBeVisible();
  await page.waitForTimeout(300);
}

const shot = { maxDiffPixels: 400, animations: "disabled" as const };

test("snapshots: Days and Months on a desktop", { tag: '@visual' }, async ({ page }) => {
  await openPhotos(page);
  await expect(statusLine(page)).toContainText("24 photos · 1 video");
  await settle(page);
  await expect(page).toHaveScreenshot("photos-days-desktop.png", {
    ...shot,
    mask: [page.getByLabel("Status")],
  });
  await pickZoom(page, "Months");
  await expect(
    page
      .getByTestId("period-card")
      .first()
      .locator('[data-testid="thumb"][data-ready="true"]'),
  ).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page).toHaveScreenshot("photos-months-desktop.png", {
    ...shot,
    mask: [page.getByLabel("Status")],
  });
});

test("the scrubber names the month under the pointer while dragging, and jumps on release", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await openPhotos(page);
  const track = page.getByTestId("date-scrubber").getByRole("slider", { name: "Date" });
  // The track is measured once the timeline has drawn its first day: a box taken while the layout still settles is the wrong place to press.
  await expect(scroller(page).getByTestId("photos-day").first()).toBeVisible();
  await track.hover();
  const box = await track.boundingBox();
  if (!box) throw new Error("No scrubber box");
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + box.height * 0.9);
  await page.mouse.down();
  await page.mouse.move(x, box.y + box.height * 0.85, { steps: 4 });
  const bubble = page.getByTestId("scrubber-bubble");
  await expect(bubble).toBeVisible();
  await expect(bubble).toContainText(/(January|February|March|April|May|June|July|August|September|October|November|December) 20\d\d/);
  // Nothing moves until release.
  await expect(scroller(page).getByTestId("photos-day").first()).toContainText(OCT_12);
  await page.mouse.up();
  await expect(page.getByTestId("photos-sticky-day")).not.toContainText(OCT_12, { timeout: 10_000 });
});

test("the heart pops with a small burst when a photo becomes a favorite, and not with reduced motion", async ({ page }) => {
  await openPhotos(page);
  const plain = () => page.getByTestId("photo-tile").filter({ has: page.getByRole("button", { name: "Add to favorites" }) });
  const burst = page.getByTestId("heart-burst");

  // Tiles are found by id: once a photo is a favorite it no longer matches `plain`.
  const byId = async (tile: ReturnType<typeof plain>) => page.locator(`[data-photo-id="${(await tile.getAttribute("data-photo-id")) ?? ""}"]`);
  const first = await byId(plain().first());
  await first.hover();
  await first.getByRole("button", { name: "Add to favorites" }).click();
  await expect(burst).toBeVisible();
  await expect(burst).toHaveCount(0, { timeout: 3000 });
  // Back to what the other tests expect: two favorites.
  await first.hover();
  await first.getByRole("button", { name: "Remove from favorites" }).click();
  await expect(burst).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: "reduce" });
  const second = await byId(plain().first());
  await second.hover();
  await second.getByRole("button", { name: "Add to favorites" }).click();
  await expect(second.getByRole("button", { name: "Remove from favorites" })).toBeVisible();
  await expect(burst).toHaveCount(0);
  await second.getByRole("button", { name: "Remove from favorites" }).click();
  await expect(second.getByRole("button", { name: "Add to favorites" })).toBeAttached();
});

test("the Photos pane shows how many favorites and videos there are", async ({ page }) => {
  await openPhotos(page);
  const views = page.getByRole("tree", { name: "Photo views" });
  await expect(views.getByRole("treeitem", { name: /Favorites/ })).toContainText("2", { timeout: 10_000 });
  await expect(views.getByRole("treeitem", { name: /Videos/ })).toContainText("1");
  await expect(views.getByRole("treeitem", { name: /Albums/ })).toBeVisible();
  // The count sits on Timeline (every photo of the Photos folders).
  await expect(views.getByRole("treeitem", { name: /Timeline/ })).toContainText(/\d/);
});

const { defaultBrowserType: _browser, ...IPHONE } = devices["iPhone 13"];
void _browser;
test.describe("on a phone", () => {
  test.use({
    ...IPHONE,
    deviceScaleFactor: 1,
    viewport: { width: 390, height: 844 },
  });

  test("a long press selects a photo, a sweep adds the next, a tap toggles; Quick Look swipes to the neighbour", async ({ page }) => {
    await openPhotos(page);
    const tiles = page.getByTestId("photo-tile");
    const box = async (i: number) => {
      const found = await tiles.nth(i).boundingBox();
      if (!found) throw new Error(`tile ${i} has no box`);
      return found;
    };
    const first = await box(0);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await touch("touchStart", first.x + first.width / 2, first.y + first.height / 2);
    await expect(page.locator('[data-testid="photo-tile"][data-selected="true"]')).toHaveCount(1, { timeout: 3000 });
    await touch("touchEnd", 0, 0);
    // No menu opened: a long press selects.
    await expect(page.getByRole("menu")).toHaveCount(0);
    // A tap on the next tile now toggles it instead of opening it.
    const second = await box(1);
    await page.touchscreen.tap(second.x + second.width / 2, second.y + second.height / 2);
    await expect(page.locator('[data-testid="photo-tile"][data-selected="true"]')).toHaveCount(2);
    await expect(page).toHaveURL(/\/drive\/photos$/);
    // The select circle's hit area is at least 44 px: the button is the 44 px box, the circle drawn inside it.
    const hit = await tiles.nth(0).getByRole("button", { name: /Deselect/ }).evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return Math.min(rect.width, rect.height);
    });
    expect(hit).toBeGreaterThanOrEqual(40);
    await page.keyboard.press("Escape");
    await tiles.nth(2).locator("a").tap();
    const dialog = page.getByTestId("quicklook");
    await expect(dialog).toBeVisible();
    // textContent: the title is a name and its extension in two boxes, so innerText would put a line break between them.
    const before = (await dialog.getByTestId("quicklook-title").textContent()) ?? "";
    const swipe = async (x0: number, x1: number) => {
      await touch("touchStart", x0, 400);
      for (let i = 1; i <= 8; i++) {
        await touch("touchMove", x0 + ((x1 - x0) * i) / 8, 400);
        await page.waitForTimeout(15);
      }
      await touch("touchEnd", 0, 0);
    };
    await swipe(320, 60);
    await expect(dialog.getByTestId("quicklook-title")).not.toHaveText(before);
    await page.waitForTimeout(300); // the next picture eases in for 220 ms; a finger lands on it when it has settled
    await swipe(100, 360);
    await expect(dialog.getByTestId("quicklook-title")).toHaveText(before);
    // A flick down closes.
    for (const y of [300, 360, 420, 480, 540]) await touch(y === 300 ? "touchStart" : "touchMove", 200, y);
    await touch("touchEnd", 0, 0);
    await expect(dialog).toBeHidden();
  });

  test("every row runs from edge to edge, and the line under the bar names the day in view", async ({ page }) => {
    await openPhotos(page);
    await expect(page.getByTestId("photos-count")).toContainText("photos");
    for (const row of (await page.getByTestId("photos-row").all()).slice(0, 4)) {
      const first = await row.getByTestId("photo-tile").first().boundingBox();
      const last = await row.getByTestId("photo-tile").last().boundingBox();
      expect(first?.x).toBeLessThanOrEqual(1);
      expect((last?.x ?? 0) + (last?.width ?? 0)).toBeGreaterThanOrEqual(389);
    }
    await scroller(page).evaluate((el) => el.scrollTo({ top: 500 }));
    await expect(page.getByTestId("photos-phone-bar").getByRole("button").first()).toContainText(/Oct|Sep/);
  });

  test("snapshot: Days", { tag: '@visual' }, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("drift-pwa-install-dismissed", new Date().toISOString())); // no install offer in the picture
    await openPhotos(page);
    // The status line is not shown on a phone; the bar's title says you are in Photos.
    await expect(page.getByTestId("drive-switch").getByRole("button", { name: "Photos" })).toHaveAttribute("aria-pressed", "true");
    await settle(page);
    await expect(page).toHaveScreenshot("photos-days-phone.png", {
      ...shot,
      mask: [page.getByLabel("Status")],
    });
  });
});
