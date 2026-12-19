/**
 * @file quick-add-phone.spec.ts
 * @description The phone's ways to put new things in the right place, against the real backend: the + on a page makes a
 * subpage in two taps (a phone page announces nothing over its keyboard); a folder opened before is a recent place in the + sheet; the title opens a
 * sheet that moves the page to a recent place in one tap; tapping the current tab at the top opens the tree, which has a + on
 * the open row; on Tasks the + opens the task form as a sheet, with "Something else" leading to the create sheet.
 */
import { expect, test, type Page } from "@playwright/test";
import { cleanUp, createItem, openPage, recordOf, session, uniqueToken } from "./page-helpers";
import { TIMEOUTS } from "./test-config";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

const sheet = (page: Page) => page.getByTestId("menu-sheet");
const where = (page: Page) => sheet(page).getByRole("region", { name: "Where" });

/** The id of the workspace's Pages folder, where the Pages tree lists pages. */
async function pagesFolder(page: Page): Promise<string> {
  const { token: auth, workspace } = await session(page);
  const found = await page.request.get("/api/collections/items/records", {
    headers: { Authorization: auth },
    params: { filter: `workspace = '${workspace}' && system = 'pages'`, fields: "id" },
  });
  return ((await found.json()) as { items: Array<{ id: string }> }).items[0]?.id ?? "";
}

/** The index page of the folder an item is in, or "" while the item has not reached the server. */
async function indexOfParent(page: Page, id: string): Promise<string> {
  const { token: auth } = await session(page);
  const headers = { Authorization: auth };
  const item = await page.request.get(`/api/collections/items/records/${id}`, { headers, params: { fields: "parent" } });
  if (!item.ok()) return "";
  const parent = ((await item.json()) as { parent: string }).parent;
  const folder = await page.request.get(`/api/collections/items/records/${parent}`, { headers, params: { fields: "index" } });
  return folder.ok() ? ((await folder.json()) as { index: string }).index : "";
}

/** The id of the page open now, once the route has moved off `from`. */
async function openedId(page: Page, from: string): Promise<string> {
  await expect.poll(() => new URL(page.url()).pathname, { timeout: TIMEOUTS.navigation }).not.toBe(`/i/${from}`);
  const match = /^\/i\/([^/?]+)/.exec(new URL(page.url()).pathname);
  expect(match?.[1]).toBeTruthy();
  return match?.[1] ?? "";
}

test("the + on a page makes a subpage in two taps; the new page announces nothing over its keyboard", async ({ page }) => {
  const id = await openPage(page, `Trip plan ${token}`);
  await page.getByTestId("create-fab").getByRole("button", { name: "Add" }).tap();
  await expect(where(page).getByRole("button", { pressed: true })).toContainText("Inside this page");
  await sheet(page).getByRole("button", { name: /^New page/ }).tap();
  const child = await openedId(page, id);
  // A new page on a phone opens with the keyboard up, so no toast sits over the editor toolbar (c4fbb232b); the page folder below shows where it went.
  await expect(page.getByText(`Page added inside Trip plan ${token}`)).toHaveCount(0);
  // The page became a page folder, and the new page is inside it (once both have synced).
  await expect.poll(() => indexOfParent(page, child), { timeout: 15_000 }).toBe(id);
});

test("a folder opened before is a recent place: the + adds there, and the title moves a page there", async ({ page }) => {
  const id = await openPage(page, `Loose page ${token}`);
  const folder = await createItem(page, { type: "folder", name: `Recipes ${token}` });
  await page.goto(`/drive/f/${folder}`);
  await expect(page.getByTestId("large-title")).toContainText(`Recipes ${token}`, { timeout: TIMEOUTS.navigation });
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible({ timeout: TIMEOUTS.navigation });

  // The + offers the folder as a chip.
  await page.getByTestId("create-fab").getByRole("button", { name: "Add" }).tap();
  await where(page).getByRole("button", { name: new RegExp(`^Recipes ${token}`) }).tap();
  await expect(sheet(page).getByRole("button", { name: /^New page/ })).toContainText(`in Recipes ${token}`);
  await sheet(page).getByRole("button", { name: "Folder", exact: true }).tap();
  await expect(page.getByText(`Folder added in Recipes ${token}`)).toBeVisible({ timeout: TIMEOUTS.navigation });

  // The title opens where the page is; the recent folder moves it in one tap.
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible({ timeout: TIMEOUTS.navigation });
  await page.getByTestId("phone-title").tap();
  await sheet(page).getByRole("menuitem", { name: `Recipes ${token}` }).tap();
  await expect.poll(async () => (await recordOf(page, id, "parent")).parent, { timeout: 15_000 }).toBe(folder);
});

test("tapping the current tab at the top opens the tree, with a + on the open row", async ({ page }) => {
  await openPage(page, `Tree start ${token}`);
  const id = await createItem(page, { type: "page", name: `Tree page ${token}.dpage`, parent: await pagesFolder(page) });
  await page.goto("/pages");
  await expect(page.getByTestId("phone-tabs")).toBeVisible({ timeout: TIMEOUTS.navigation });
  await page.getByTestId("phone-tabs").getByRole("link", { name: "Pages" }).tap();
  const drawer = page.getByRole("dialog", { name: "Pages" });
  await expect(drawer).toBeVisible();
  await drawer.getByRole("treeitem", { name: new RegExp(`Tree page ${token}`) }).tap();
  await expect(page).toHaveURL(new RegExp(`/i/${id}`));
  // The tree button in the header opens it as well; the open row has its +.
  await page.getByRole("button", { name: "Browse pages" }).tap();
  // The + is hidden from assistive technology (a tree owns only tree items, the item menu offers the same): includeHidden finds it.
  await drawer.getByRole("button", { name: `Add subpage to Tree page ${token}`, includeHidden: true }).tap();
  // The open page's own place: the sheet names it Inside this page.
  await expect(where(page).getByRole("button", { pressed: true })).toContainText("Inside this page");
  await expect(sheet(page).getByRole("button", { name: /^New page/ })).toContainText(`inside Tree page ${token}`);
});

test("on Tasks the + opens the task form as a sheet, and Something else leads to the create sheet", async ({ page }) => {
  await openPage(page, `Tasks start ${token}`);
  await page.goto("/tasks");
  await page.getByTestId("create-fab").getByRole("button", { name: "New task" }).tap();
  await expect(sheet(page)).toHaveAccessibleName("New task");
  await expect(page.getByRole("button", { name: "Create task" })).toBeVisible();
  await page.getByRole("button", { name: "Something else" }).tap();
  await expect(page.getByTestId("create-sheet")).toBeVisible();
  await expect(sheet(page).getByRole("button", { name: /^New task list/ })).toBeVisible();
});
