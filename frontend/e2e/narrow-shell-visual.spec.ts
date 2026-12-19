/**
 * @file narrow-shell-visual.spec.ts
 * @description A desktop browser gets the shell that fits its width: the phone shell below 768 px, the compact shell (rail only; the pane floats over the stage on hover or the pane shortcut) from 768 to 1100 px, the full shell above 1100 px. Checked at 390, 700 and 1280 px in every section (Drive, Pages, Tasks, Photos, Bases, Smart, Whiteboards, Settings) with a snapshot of each, and a resize across the breakpoint keeps the open item.
 *
 * Runs as the `visual` project. The smart folder it opens is named "E2E-N ..." and removed afterwards.
 */
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSettingsPage, openSignedIn } from "./test-config";
import { DEMO_STATE } from "./ports";
import { cleanUp, session } from "./page-helpers";

test.describe.configure({ mode: "serial" });

const HIDE_RECENT = fileURLToPath(new URL("./recent-hidden.css", import.meta.url));
const DATES_HIDDEN = fileURLToPath(new URL("./dates-hidden.css", import.meta.url));
const PREFIX = "E2E-N ";

// The phone shell is shown once, at 390 px (700 px draws the same shell), for the sections no other spec shows on a phone; the full shell only
// for Settings, which has no desktop snapshot elsewhere. Drive, Pages and Tasks are covered by shell-visual and mobile-visual.
const SHOTS = new Set(["bases-390", "photos-390", "settings-390", "smart-390", "whiteboards-390", "settings-1280"]);

const WIDTHS = [
  { width: 390, shell: "phone" },
  { width: 700, shell: "phone" },
  { width: 1280, shell: "full" },
] as const;

// The compact shell (768 to 1100 px) has its own checks below, so the width list above stays the three the person named.
const COMPACT_WIDTH = 900;

const EMPTY_SMART = {
  version: 1,
  show: [],
  scope: { kind: "workspace" },
  root: { op: "all", rules: [] },
  display: { view: "list", groupBy: "none", sortBy: "modified", sortDir: "asc" },
  placement: { sidebar: true, rail: false, home: false, today: false, badge: "quiet" },
};

let smartId = "";

test.beforeAll(async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: DEMO_STATE })).newPage();
  await openSignedIn(page, "/drive");
  const { token, workspace } = await session(page);
  const response = await page.request.post("/api/collections/items/records", {
    headers: { Authorization: token },
    data: { workspace, parent: "", name: `${PREFIX}due soon.dsmart`, type: "smart", doc: EMPTY_SMART },
  });
  expect(response.ok(), await response.text()).toBe(true);
  smartId = ((await response.json()) as { id: string }).id;
  await page.context().close();
});

test.afterAll(async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: DEMO_STATE })).newPage();
  await openSignedIn(page, "/drive");
  await cleanUp(page, PREFIX);
  const { token } = await session(page);
  await page.request.delete(`/api/items/${smartId}`, { headers: { Authorization: token } });
  await page.request.delete(`/api/trash/${smartId}`, { headers: { Authorization: token } });
  await page.context().close();
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("drift-settings", JSON.stringify({ state: { theme: "light", sidebar: { recentItemsCount: 5 } }, version: 1 }));
    localStorage.setItem("drift-navigation", JSON.stringify({ state: { sidePanelOpen: false }, version: 1 }));
    localStorage.setItem("drift-pwa-install-dismissed", new Date().toISOString());
  });
});

/** Which shell the page is showing: the phone tab bar, or the desktop rail. */
async function shellOf(page: Page): Promise<{ rail: boolean; tabs: boolean; pane: boolean }> {
  return {
    rail: await page.getByTestId("rail").isVisible(),
    tabs: (await page.getByTestId("phone-tabs").count()) > 0,
    // The docked pane is the first column of the frame's card; a floating one is the compact pane instead.
    pane: (await page.locator("[data-frame-card] > aside[aria-label='Sidebar']").count()) > 0,
  };
}

async function openSettings(page: Page, shell: "phone" | "full"): Promise<void> {
  if (shell === "phone") {
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Settings" }).click();
    // A phone lists the sections; each opens as a page from there.
    await expect(page.getByRole("navigation", { name: "Settings sections" })).toBeVisible();
  } else {
    await openSettingsPage(page);
  }
}

const SECTIONS: Array<{ name: string; path: () => string; ready: (page: Page) => ReturnType<Page["getByTestId"]> }> = [
  { name: "drive", path: () => "/drive", ready: (page) => page.getByRole("main") },
  { name: "pages", path: () => "/pages", ready: (page) => page.getByRole("list", { name: "Templates" }) },
  { name: "tasks", path: () => "/tasks/inbox", ready: (page) => page.getByRole("combobox", { name: "Add a task" }) },
  { name: "photos", path: () => "/drive/photos", ready: (page) => page.getByTestId("photos-view") },
  { name: "bases", path: () => "/bases", ready: (page) => page.getByRole("main") },
  { name: "smart", path: () => `/i/${smartId}`, ready: (page) => page.getByRole("main") },
  { name: "whiteboards", path: () => "/whiteboards", ready: (page) => page.getByRole("main") },
  { name: "settings", path: () => "/drive", ready: (page) => page.getByRole("main") },
];

for (const { width, shell } of WIDTHS) {
  test.describe(`${width} px wide`, () => {
    test.use({ viewport: { width, height: 844 } });

    for (const section of SECTIONS) {
      test(`${section.name}: the ${shell} shell`, { tag: SHOTS.has(`${section.name}-${width}`) ? "@visual" : [] }, async ({ page }) => {
        await page.goto(section.path());
        await expect(section.ready(page)).toBeVisible({ timeout: TIMEOUTS.navigation });
        if (section.name === "settings") await openSettings(page, shell);
        else if (section.name === "pages")
          await page.addStyleTag({ content: 'ul[aria-label="Recent pages"] { display: none !important; }' });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(400);

        const state = await shellOf(page);
        if (shell === "phone") expect(state, "phone shell: tab bar, no rail").toMatchObject({ rail: false, tabs: true });
        else expect(state, "full shell: rail and pane, no tab bar").toMatchObject({ rail: true, tabs: false, pane: true });
        // The page never scrolls sideways at a narrow width.
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

        if (SHOTS.has(`${section.name}-${width}`)) await expect(page).toHaveScreenshot(`narrow-${section.name}-${width}.png`, {
          maxDiffPixels: 300,
          animations: "disabled",
          caret: "hide",
          stylePath: [HIDE_RECENT, DATES_HIDDEN],
          // The smart folder lists everything in the drive, with relative times and ties in its sort order: its rows and count are masked.
          mask: [page.getByTestId("item-time"), page.getByTestId("storage-meter"), page.getByLabel("Status", { exact: true }), page.getByTestId("smart-row"), page.getByTestId("smart-count"), page.getByTestId("journal-card")],
        });
      });
    }
  });
}

test.describe("a 390 px desktop window", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: false });

  test("gets the phone shell and a stage as wide as the window", async ({ page }) => {
    await page.goto("/pages");
    await expect(page.getByRole("list", { name: "Templates" })).toBeVisible({ timeout: TIMEOUTS.navigation });
    expect(await shellOf(page)).toMatchObject({ rail: false, tabs: true });
    const box = await page.getByRole("main").boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(330);
  });
});

test.describe("768 to 1100 px", () => {
  test.use({ viewport: { width: COMPACT_WIDTH, height: 844 } });

  test("the rail stays, the pane floats open over a stage that keeps its width", async ({ page }) => {
    await page.goto("/pages");
    await expect(page.getByRole("list", { name: "Templates" })).toBeVisible({ timeout: TIMEOUTS.navigation });
    expect(await shellOf(page)).toMatchObject({ rail: true, tabs: false, pane: false });
    await expect(page.getByTestId("compact-pane")).toHaveCount(0);
    const before = await page.getByRole("main").boundingBox();

    // Resting the pointer on the rail's views opens the pane; leaving closes it.
    await page.getByRole("link", { name: "Pages", exact: true }).hover();
    await expect(page.getByTestId("compact-pane")).toBeVisible();
    expect((await page.getByRole("main").boundingBox())?.width).toBe(before?.width);
    await page.mouse.move(600, 400);
    await expect(page.getByTestId("compact-pane")).toHaveCount(0);

    // The shortcut opens it and Escape closes it.
    await page.keyboard.press("ControlOrMeta+Backslash");
    await expect(page.getByTestId("compact-pane")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("compact-pane")).toHaveCount(0);
  });

  test("picking something in the pane slides it away", async ({ page }) => {
    await page.goto("/pages");
    await expect(page.getByRole("list", { name: "Templates" })).toBeVisible({ timeout: TIMEOUTS.navigation });
    await page.keyboard.press("ControlOrMeta+Backslash");
    await page.getByTestId("compact-pane").getByRole("treeitem", { name: "Journal" }).click();
    await expect(page.getByTestId("compact-pane")).toHaveCount(0);
  });
});

test.describe("resizing across the breakpoint", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("keeps the open item and switches shells live", async ({ page }) => {
    await page.goto(`/i/${smartId}`);
    await expect(page.getByRole("main")).toBeVisible({ timeout: TIMEOUTS.navigation });
    expect(await shellOf(page)).toMatchObject({ rail: true, tabs: false });

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("phone-tabs")).toBeVisible();
    await expect(page.getByTestId("rail")).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe(`/i/${smartId}`);
    await expect(page.getByRole("main")).toBeVisible();

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByTestId("rail")).toBeVisible();
    await expect(page.getByTestId("phone-tabs")).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe(`/i/${smartId}`);
  });
});
