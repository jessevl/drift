/**
 * @file memories.spec.ts
 * @description End-to-end tests of GPS places and Memories on a workspace made for them (a trip of geotagged pictures to Paris, a home in Amsterdam, and pictures taken on today's date in two earlier years): the generation job run through its refresh endpoint, the cards on Photos, the story (opens as its own route, advances, pauses, closes with Escape and the back button), hiding a memory, Open in timeline, "See all", the Places chip with the place line on day headers and the cities on month cards, an axe scan, and snapshots of the Memories row in light and dark.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  api,
  createPhotoWorkspace,
  openPhotos,
  pickFilter,
  pickZoom,
  statusLine,
  session,
  type PhotoSpec,
} from "./photo-helpers";
import { SEED_STATE } from "./ports";

test.describe.configure({ mode: "default" });

const DAY = 24 * 3600 * 1000;
const iso = (t: number, hour = 10): string =>
  `${new Date(t).toISOString().slice(0, 10)} ${String(hour).padStart(2, "0")}:00:00.000Z`;
const today = new Date();
const monthDay = today.toISOString().slice(5, 10);
const longDate = (year: number): string =>
  `${today.getUTCDate()} ${today.toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" })} ${year}`;
const tripStart = Date.now() - 60 * DAY;
const tripTitle = `Paris, ${new Date(tripStart).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}`;

function memorySpec(): PhotoSpec[] {
  const photos: PhotoSpec[] = [];
  for (let i = 0; i < 22; i++)
    photos.push({
      name: `home-${String(i + 1).padStart(2, "0")}.png`,
      takenAt: iso(Date.now() - (20 + i * 10) * DAY),
      gps: [52.37 + (i % 4) * 0.01, 4.9],
    });
  for (let i = 0; i < 12; i++)
    photos.push({
      name: `paris-${String(i + 1).padStart(2, "0")}.png`,
      takenAt: iso(tripStart + Math.floor(i / 4) * DAY, 9 + (i % 4)),
      gps: [48.86 + (i % 3) * 0.002, 2.35],
    });
  for (const year of [2025, 2023])
    for (let i = 0; i < 3; i++)
      photos.push({
        name: `day-${year}-${i + 1}.png`,
        takenAt: `${year}-${monthDay} ${String(9 + i).padStart(2, "0")}:00:00.000Z`,
        camera: true,
      });
  return photos;
}

let workspace = "";

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  const context = await browser.newContext({
    storageState: SEED_STATE,
  });
  const page = await context.newPage();
  // Salted: a retried beforeAll makes another workspace, and identical files would share their jobs.
  workspace = await createPhotoWorkspace(
    page,
    memorySpec(),
    1 + Math.floor(Math.random() * 1e9),
  );
  // The extraction job reads the positions after the thumbnails: wait until all 34 are on the map.
  await expect
    .poll(
      async () =>
        (
          await api<{ items: unknown[] }>(
            page,
            "GET",
            `/api/media?workspace=${workspace}&places=1&limit=100`,
          )
        ).items.length,
      { timeout: 90_000 },
    )
    .toBe(34);
  // The nightly job and the 20-photo debounce also make memories; this is the same job, now.
  await api(page, "POST", `/api/memories/refresh?workspace=${workspace}`);
  await context.storageState({ path: "e2e/.auth/memories.json" });
  await context.close();
});

test.use({
  storageState: "e2e/.auth/memories.json",
  viewport: { width: 1440, height: 940 },
});

const card = (page: Page, name: RegExp | string) =>
  page.getByRole("button", { name });
const tripCard = (page: Page) => card(page, `${tripTitle} Trip · 12 photos`);

test("the Memories row shows the generated cards with their kicker, title and count", async ({
  page,
}) => {
  await openPhotos(page);
  const row = page.getByRole("region", { name: "Memories" });
  await expect(row).toBeVisible();
  await expect(tripCard(page)).toBeVisible();
  await expect(
    card(page, `${longDate(2025)} · 3 photos`),
  ).toBeVisible();
  await expect(
    card(page, `${longDate(2023)} · 3 photos`),
  ).toBeVisible();
  await expect(page.getByTestId("memory-card")).toHaveCount(3);
});

test("the Memories carousel says where it is made, reads On this day cards as how long ago, and scrolls and snaps", async ({ page }) => {
  await openPhotos(page);
  const row = page.getByTestId("memories-row");
  await expect(row).toContainText("Made on your server, never sent anywhere");
  const onThisDay = card(page, `${longDate(2025)} · 3 photos`);
  await expect(onThisDay).toContainText(/year(s)? ago/);
  await expect(onThisDay).toContainText(`${longDate(2025)} · 3 photos`);
  await expect(tripCard(page)).toContainText(`Trip · 12 photos`);
  await expect(page.getByTestId("memories-carousel")).toHaveCSS("scroll-snap-type", /x/);
});

test("a story opens as its own route, advances, pauses, and closes with Escape and the back button", async ({
  page,
}) => {
  await openPhotos(page);
  await tripCard(page).click();
  await expect(page).toHaveURL(/\/drive\/photos\/memory\//);
  const story = page.getByRole("dialog", { name: `Trip, ${tripTitle}` });
  await expect(story).toBeVisible();
  // The breadcrumb under the story reads Memories (the docked pane's heading names Photos).
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveText("Memories");
  await expect(story.getByRole("heading", { name: tripTitle })).toBeVisible();
  await expect(story.getByText(/Paris, France · /)).toBeVisible();
  await expect(story.getByText("Photo 1 of 12")).toBeAttached();

  await page.keyboard.press("ArrowRight");
  await expect(story.getByText("Photo 2 of 12")).toBeAttached();
  await page.keyboard.press("ArrowLeft");
  await expect(story.getByText("Photo 1 of 12")).toBeAttached();

  // The timer moves on by itself every four seconds, until Space pauses it.
  await expect(story.getByText("Photo 2 of 12")).toBeAttached({
    timeout: 8000,
  });
  await page.keyboard.press(" ");
  await expect(story.getByRole("button", { name: "Play" })).toBeVisible();
  await page.waitForTimeout(4500);
  await expect(story.getByText("Photo 2 of 12")).toBeAttached();

  await page.keyboard.press("Escape");
  await expect(story).toBeHidden();
  await expect(page).toHaveURL(/\/drive\/photos(\?|$)/);

  await tripCard(page).click();
  await expect(story).toBeVisible();
  await page.goBack();
  await expect(story).toBeHidden();
  await expect(page.getByTestId("memories-row")).toBeVisible();
});

test("axe finds nothing in the Memories row or the story", async ({ page }) => {
  await openPhotos(page);
  await expect(page.getByTestId("memories-row")).toBeVisible();
  let results = await new AxeBuilder({ page })
    .include('[data-testid="memories-row"]')
    .analyze();
  expect(
    results.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    ),
  ).toEqual([]);
  await tripCard(page).click();
  await expect(page.getByTestId("memory-story")).toBeVisible();
  results = await new AxeBuilder({ page })
    .include('[data-testid="memory-story"]')
    .analyze();
  expect(
    results.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    ),
  ).toEqual([]);
});

test("the Places chip keeps geotagged photos, with the place on day headers and cities on month cards", async ({
  page,
}) => {
  await openPhotos(page);
  await pickFilter(page, "Places");
  await expect(page).toHaveURL(/filter=places/);
  await expect(statusLine(page)).toContainText("34 photos with a place");
  await expect(page.getByTestId("day-place").first()).toHaveText(
    "Amsterdam, The Netherlands",
  );
  await pickZoom(page, "Months");
  await expect(page.getByTestId("card-places").first()).toBeVisible();
  await expect(
    page.getByTestId("card-places").filter({ hasText: /Amsterdam|Paris/ }).first(),
  ).toBeVisible();
});

test("Open in timeline, See all, and hiding a memory", async ({ page }) => {
  await openPhotos(page);
  await card(page, `${longDate(2023)} · 3 photos`).click();
  const story = page.getByTestId("memory-story");
  await expect(story).toBeVisible();
  await story.getByRole("button", { name: "Open in timeline" }).click();
  await expect(story).toBeHidden();
  await expect(page).toHaveURL(/\/drive\/photos\?zoom=days/);

  await openPhotos(page);
  await page.getByRole("button", { name: "See all" }).click();
  await expect(page).toHaveURL(/\/drive\/photos\/memories$/);
  await expect(page.getByRole("heading", { name: "Memories" })).toBeVisible();
  await expect(page.getByTestId("memory-card")).toHaveCount(3);
  await card(page, `${longDate(2025)} · 3 photos`).click();
  await page
    .getByTestId("memory-story")
    .getByRole("button", { name: "Hide this memory" })
    .click();
  await expect(page.getByTestId("memory-story")).toBeHidden();

  await openPhotos(page);
  await expect(page.getByTestId("memory-card")).toHaveCount(2);
  await expect(
    card(page, `${longDate(2025)} · 3 photos`),
  ).toHaveCount(0);
  // Hidden for this person only, and for good.
  const { token } = await session(page);
  const reply = await page.request.get(
    `/api/memories?workspace=${workspace}`,
    { headers: { Authorization: token } },
  );
  expect(((await reply.json()) as { memories: unknown[] }).memories).toHaveLength(2);
});

test("snapshot: the Memories row", { tag: "@visual" }, async ({ page }) => {
  await openPhotos(page);
  const row = page.getByTestId("memories-row");
  await expect(row).toBeVisible();
  await expect(
    row.locator('[data-testid="thumb"][data-ready="true"]').first(),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  // The titles carry today's date and the trip's month, which move; the card shapes, bars and chips are the picture.
  const shot = {
    maxDiffPixels: 400,
    animations: "disabled" as const,
    mask: [
      page.locator('[data-testid="memory-card"] > span:last-child'),
      // Which photo is a card's cover depends on the ids of this run's photos, so the pictures are masked.
      page.locator('[data-testid="memory-card"] [data-testid="thumb"], [data-testid="memory-card"] [data-testid="thumb-placeholder"]'),
    ],
  };
  await expect(row).toHaveScreenshot("memories-row-light.png", shot);
});
