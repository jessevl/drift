/**
 * @file phone-search-and-offline.spec.ts
 * @description End-to-end checks of the phone shell (390x844, touch): search opened from a task list in a Tasks folder, or from a page in a Pages folder, covers the whole workspace with the folder as a chip to turn on, and a folder search with no hit there widens by itself and says so, and a page is found by its tag; the task sheet's Close is a 44 px target on touch; offline, the pill under the header covers none of the Tasks view tabs (Inbox, Today) nor a list's first row; offline before the service worker controls the page, lazy chunks that fail to download (a clay picture, Quick Look's warm-up) leave the view up and raise no unhandled rejection.
 *
 * Each test names what it makes with a token of its own and removes it afterwards.
 */
import { devices, expect, test, type Locator, type Page } from "@playwright/test";
import { cleanUp, session, uniqueToken } from "./page-helpers";
import { createTask, synced } from "./tasks-helpers";
import { TIMEOUTS } from "./test-config";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: devices["Pixel 7"].userAgent });

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page, context }) => {
  await context.setOffline(false);
  if (!page.url().startsWith("http")) return;
  const { token: auth } = await session(page);
  const tasks = await page.request.get("/api/collections/tasks/records", { headers: { Authorization: auth }, params: { filter: `title ~ '${token}'`, fields: "id", perPage: 100 } });
  for (const task of ((await tasks.json()) as { items: Array<{ id: string }> }).items)
    await page.request.delete(`/api/collections/tasks/records/${task.id}`, { headers: { Authorization: auth } });
  await cleanUp(page, token);
});

/** The phone has no sidebar to wait on: open a route and wait for the session and the sync. */
async function openPhone(page: Page, path = "/tasks/inbox"): Promise<void> {
  await page.goto(path);
  await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
  await synced(page);
}

/**
 * Offline, a phone has the app from its service worker; without one the idle warm-up of lazy chunks fails and the app
 * shows its error screen (see known-issues). The worker claims the page when it first activates.
 */
async function waitForWorker(page: Page): Promise<void> {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 30_000 });
}

/** Makes an item through the record API, in a system folder (`tasks`, `pages`) or under a parent. */
async function make(page: Page, data: { name: string; type: string; system?: string; parent?: string; doc?: unknown }): Promise<string> {
  const { token: auth, workspace } = await session(page);
  const headers = { Authorization: auth };
  let parent = data.parent ?? "";
  if (data.system) {
    const folder = await page.request.get("/api/collections/items/records", { headers, params: { filter: `workspace = '${workspace}' && system = '${data.system}'`, fields: "id" } });
    parent = ((await folder.json()) as { items: Array<{ id: string }> }).items[0]?.id ?? "";
  }
  const response = await page.request.post("/api/collections/items/records", { headers, data: { workspace, parent, name: data.name, type: data.type, ...(data.doc ? { doc: data.doc } : {}) } });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { id: string }).id;
}

/** A Tasks folder "Home" with a "Groceries" list in it, and a Pages folder "Recipes" with a "Pancakes" page in it. */
async function groceriesAndRecipes(page: Page): Promise<{ list: string; recipe: string }> {
  const home = await make(page, { name: `${token} Home`, type: "folder", system: "tasks" });
  const list = await make(page, { name: `${token} Groceries.dtasks`, type: "tasks", parent: home, doc: { sections: [], viewSettings: {} } });
  const recipes = await make(page, { name: `${token} Recipes`, type: "folder", system: "pages" });
  const recipe = await make(page, { name: `${token} Pancakes.dpage`, type: "page", parent: recipes });
  return { list, recipe };
}

async function openSearch(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Search", exact: true }).tap();
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe("search from a Tasks list or a page", () => {
  test("from Tasks › Home › Groceries: the whole workspace, Home is a chip that is off; turned on with no hit there, it widens", async ({ page }) => {
    await openPhone(page);
    const { list } = await groceriesAndRecipes(page);
    await page.goto(`/i/${list}`);
    await synced(page);
    const dialog = await openSearch(page);
    await expect(dialog.getByTestId("scope-chip")).toHaveCount(0);
    await expect(dialog.getByTestId("scope-chip-off")).toHaveText(`Search in ${token} Home`);
    await dialog.getByRole("combobox").fill(`${token} Pancakes`);
    await expect(dialog.getByRole("option", { name: new RegExp(`${token} Pancakes`) })).toBeVisible({ timeout: TIMEOUTS.navigation });
    // The page is the default, not the Create row.
    await expect(dialog.getByRole("option", { selected: true })).toContainText(`${token} Pancakes`);
    // Turned on: nothing in Home matches, so the search widens to the workspace and says so.
    await dialog.getByTestId("scope-chip-off").tap();
    await expect(dialog.getByTestId("palette-widened")).toHaveText(`Nothing in ${token} Home. Showing the whole workspace.`, { timeout: TIMEOUTS.navigation });
    await expect(dialog.getByTestId("scope-chip")).toHaveCount(0);
    await expect(dialog.getByRole("option", { name: new RegExp(`${token} Pancakes`) })).toBeVisible();
    // The workspace has it, so no "nothing found" line; a word found nowhere gets one above the Create row.
    await expect(dialog.getByTestId("palette-nothing")).toHaveCount(0);
    await dialog.getByRole("combobox").fill(`${token} zzqx`);
    await expect(dialog.getByTestId("palette-nothing")).toHaveText(`Nothing found for “${token} zzqx”`, { timeout: TIMEOUTS.navigation });
  });

  test("from a page in Pages › Recipes: the whole workspace, Recipes is a chip that is off", async ({ page }) => {
    await openPhone(page);
    const { recipe } = await groceriesAndRecipes(page);
    await page.goto(`/i/${recipe}`);
    await expect(page.getByTestId("page-editor-surface")).toBeVisible({ timeout: TIMEOUTS.navigation });
    const dialog = await openSearch(page);
    await expect(dialog.getByTestId("scope-chip")).toHaveCount(0);
    await expect(dialog.getByTestId("scope-chip-off")).toHaveText(`Search in ${token} Recipes`);
    await dialog.getByRole("combobox").fill(`${token} Groceries`);
    await expect(dialog.getByRole("option", { name: new RegExp(`${token} Groceries`) })).toBeVisible({ timeout: TIMEOUTS.navigation });
    await dialog.getByTestId("scope-chip-off").tap();
    await expect(dialog.getByTestId("palette-widened")).toHaveText(`Nothing in ${token} Recipes. Showing the whole workspace.`, { timeout: TIMEOUTS.navigation });
    await expect(dialog.getByRole("option", { name: new RegExp(`${token} Groceries`) })).toBeVisible();
  });
});

test("a page is found by its tag and is the default result", async ({ page }) => {
  await openPhone(page);
  const recipes = await make(page, { name: `${token} Recipes`, type: "folder", system: "pages" });
  const { token: auth } = await session(page);
  const id = await make(page, { name: `${token} Shakshuka.dpage`, type: "page", parent: recipes });
  const tagged = await page.request.patch(`/api/collections/items/records/${id}`, { headers: { Authorization: auth }, data: { tags: [`${token}recipe`] } });
  expect(tagged.ok(), await tagged.text()).toBe(true);
  await page.goto("/tasks/inbox");
  await synced(page);
  const dialog = await openSearch(page);
  await dialog.getByRole("combobox").fill(`${token}recipe`);
  const option = dialog.getByRole("option", { name: new RegExp(`${token} Shakshuka`) });
  await expect(option).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(dialog.getByRole("option", { selected: true })).toContainText(`${token} Shakshuka`);
});

test("the task sheet's Close is a 44 px target on touch", async ({ page }) => {
  await openPhone(page);
  const list = await make(page, { name: `${token} Sheet.dtasks`, type: "tasks", system: "tasks", doc: { sections: [], viewSettings: {} } });
  await createTask(page, { list, title: `${token} close me` });
  await page.goto(`/i/${list}`);
  await synced(page);
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
  await page.getByRole("button", { name: `${token} close me` }).tap();
  await expect(page.getByLabel("Task title")).toHaveValue(`${token} close me`, { timeout: TIMEOUTS.navigation });
  const sheet = page.getByRole("dialog").filter({ has: page.getByTestId("task-detail") });
  const closes = sheet.getByRole("button", { name: "Close", exact: true });
  await expect(closes.first()).toBeVisible();
  for (const close of await closes.all()) {
    const box = await close.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    });
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await closes.first().tap();
  await expect(page.getByTestId("task-detail")).toHaveCount(0);
});

/** Whether two client rectangles share any area. */
async function overlaps(a: Locator, b: Locator): Promise<boolean> {
  const [x, y] = await Promise.all([a.boundingBox(), b.boundingBox()]);
  if (!x || !y) throw new Error("no box");
  return x.x < y.x + y.width && y.x < x.x + x.width && x.y < y.y + y.height && y.y < x.y + x.height;
}

test.describe("offline pill and the Tasks view tabs", () => {
  for (const view of ["inbox", "today"] as const) {
    test(`offline on ${view}: the pill covers none of the view tabs`, async ({ page, context }) => {
      await openPhone(page, `/tasks/${view}`);
      const tabs = page.getByRole("navigation", { name: "Task filters" });
      await expect(tabs).toBeVisible();
      await waitForWorker(page);
      await context.setOffline(true);
      const pill = page.getByTestId("phone-offline-pill");
      await expect(pill).toHaveText("Offline");
      await expect.poll(() => overlaps(pill, tabs)).toBe(false);
      for (const name of ["Inbox", "Today", "Upcoming", "All tasks"]) {
        const tab = tabs.getByRole("link", { name: new RegExp(`^${name}`) });
        if (await tab.isVisible()) expect(await overlaps(pill, tab)).toBe(false);
      }
      // The tabs rest below the pill.
      expect((await tabs.boundingBox())?.y ?? 0).toBeGreaterThanOrEqual(((await pill.boundingBox())?.y ?? 0) + ((await pill.boundingBox())?.height ?? 0));
    });
  }

  test("offline on a list: the pill covers none of its first row", async ({ page, context }) => {
    await openPhone(page);
    const list = await make(page, { name: `${token} Offline.dtasks`, type: "tasks", system: "tasks", doc: { sections: [], viewSettings: {} } });
    await createTask(page, { list, title: `${token} first row` });
    await page.goto(`/i/${list}`);
    await synced(page);
    const row = page.getByRole("button", { name: `${token} first row` });
    await expect(row).toBeVisible();
    await waitForWorker(page);
    await context.setOffline(true);
    const pill = page.getByTestId("phone-offline-pill");
    await expect(pill).toHaveText("Offline");
    await expect.poll(() => overlaps(pill, row)).toBe(false);
  });
});

test.describe("offline before the service worker has the chunks", () => {
  test.use({ serviceWorkers: "block" });

  test("a picture and the warm-ups that fail to download leave Inbox up, with its offline pill", async ({ page, context }) => {
    const failedImports: string[] = [];
    page.on("pageerror", (error) => {
      if (/dynamically imported module/.test(error.message)) failedImports.push(error.message);
    });
    // The clay pictures and Quick Look's idle warm-up are held until the network is gone, then fail as they would offline;
    // a request made once offline fails at once.
    let goOffline: () => void = () => undefined;
    const offline = new Promise<void>((resolve) => (goOffline = resolve));
    let requests = 0;
    await page.route(/\/assets\/(Pictures|QuickLook|ImageViewer)-[^/]*\.js$/, async (route) => {
      requests += 1;
      await offline;
      await route.abort("internetdisconnected");
    });
    await openPhone(page, "/tasks/inbox");
    const tabs = page.getByRole("navigation", { name: "Task filters" });
    await expect(tabs).toBeVisible();
    // Quick Look's warm-up asks for its chunks when the browser is idle (at most 3 s after the shell mounts), and Inbox's picture for the clay kit.
    await expect.poll(() => requests, { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
    await context.setOffline(true);
    goOffline();
    await expect(page.getByTestId("phone-offline-pill")).toHaveText("Offline");
    // A lazy component that failed is shown again after React's Suspense throttle (300 ms), and the error screen's own picture
    // tries the chunk once more: the crash screen came within half a second. Watch for it for two seconds.
    const crashed = await page
      .waitForFunction(() => document.body.innerText.includes("Something went wrong"), undefined, { timeout: 2_000 })
      .then(() => true, () => false);
    expect(crashed).toBe(false);
    await expect(tabs).toBeVisible();
    expect(failedImports).toEqual([]);
  });
});
