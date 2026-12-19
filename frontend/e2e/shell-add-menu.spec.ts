/**
 * @file shell-add-menu.spec.ts
 * @description End-to-end checks of the tree's +, as the steps a person takes: in Pages, Drive and Tasks the add menu opens with the focus on its main action and on its solid surface from the first frame (no fade from see-through), and in Pages "+", Enter and typing make and name a subpage.
 *
 * Each test names what it makes with a token of its own and removes it afterwards.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { cleanUp, createItem, session, uniqueToken } from "./page-helpers";
import { TIMEOUTS, openSignedIn } from "./test-config";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  if (!page.url().startsWith("http")) return;
  await cleanUp(page, token);
});

/** The id of a system folder (`pages`, `tasks`) of the open workspace. */
async function systemFolder(page: Page, system: string): Promise<string> {
  const { token: auth, workspace } = await session(page);
  const response = await page.request.get("/api/collections/items/records", { headers: { Authorization: auth }, params: { filter: `workspace = '${workspace}' && system = '${system}'`, fields: "id" } });
  return ((await response.json()) as { items: Array<{ id: string }> }).items[0]?.id ?? "";
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 960 } });

  test("the Pages tree's +: focus on New page, Enter makes the subpage and typing names it; the menu is solid from its first frame", async ({ page }) => {
    await openSignedIn(page, "/pages");
    const parent = await createItem(page, { type: "page", name: `E2E Bike ${token}.dpage`, parent: await systemFolder(page, "pages") });
    await page.goto("/pages");
    const row = page.getByRole("treeitem", { name: new RegExp(`E2E Bike ${token}`) });
    await expect(row).toBeVisible({ timeout: TIMEOUTS.navigation });
    await row.hover();
    await page.getByRole("button", { name: `Add subpage to E2E Bike ${token}`, includeHidden: true }).click();
    const panel = page.getByRole("dialog", { name: "Add" });
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId("create-main")).toBeFocused();
    await expect(panel.getByTestId("create-main")).toContainText("New page");
    expect(await fadesFromSeeThrough(panel)).toBe(false);

    await page.keyboard.press("Enter");
    await expect(page).not.toHaveURL(new RegExp(`/i/${parent}$`), { timeout: 15_000 });
    await expect(page.getByLabel("Page title")).toBeFocused();
    await page.keyboard.type(`E2E Sub ${token}`, { delay: 20 });
    await page.keyboard.press("Enter");
    const childId = new URL(page.url()).pathname.split("/").pop() ?? "";
    const { token: auth } = await session(page);
    await expect
      .poll(async () => {
        const response = await page.request.get(`/api/collections/items/records/${childId}`, { headers: { Authorization: auth }, params: { fields: "name" } });
        return ((await response.json()) as { name?: string }).name;
      }, { timeout: 10_000 })
      .toBe(`E2E Sub ${token}.dpage`);
  });

  test("the Drive and Tasks trees' +: focus on the main action, Enter runs it, the menu is solid from its first frame", async ({ page }) => {
    await openSignedIn(page, "/drive");
    await createItem(page, { type: "folder", name: `E2E Folder ${token}` });
    // A Tasks folder shows in the tree with a list in it.
    const home = await createItem(page, { type: "folder", name: `E2E Home ${token}`, parent: await systemFolder(page, "tasks") });
    await createItem(page, { type: "tasks", name: `E2E Chores ${token}.dtasks`, parent: home, doc: { sections: [], viewSettings: {} } });
    for (const [path, name] of [["/drive", `E2E Folder ${token}`], ["/tasks", `E2E Home ${token}`]] as const) {
      await page.goto(path);
      const row = page.getByRole("treeitem", { name: new RegExp(name) });
      await expect(row).toBeVisible({ timeout: TIMEOUTS.navigation });
      await row.hover();
      await page.getByRole("button", { name: `Add inside ${name}`, includeHidden: true }).click();
      const panel = page.getByRole("dialog", { name: "Add" });
      await expect(panel.getByTestId("create-main")).toBeFocused();
      expect(await fadesFromSeeThrough(panel)).toBe(false);
      await page.keyboard.press("Enter");
      await expect(panel).toHaveCount(0);
    }
  });
});

/** Whether a panel's opening animation starts below full opacity (it would show the page through it while it plays). */
async function fadesFromSeeThrough(panel: Locator): Promise<boolean> {
  return panel.evaluate((element) =>
    element
      .getAnimations()
      .flatMap((animation) => (animation.effect instanceof KeyframeEffect ? animation.effect.getKeyframes() : []))
      .some((frame) => frame.opacity !== undefined && Number(frame.opacity) < 1),
  );
}
