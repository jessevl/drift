/**
 * @file shell-add-subpage.spec.ts
 * @description End-to-end check of the Pages tree's + for a fast typist: hover a page, click its +, press Enter and type the name straight away, with no wait for the page. The new page is open, its title reads what was typed, and the focus is in the title, never on a toast.
 *
 * Each test names what it makes with a token of its own and removes it afterwards.
 */
import { expect, test, type Page } from "@playwright/test";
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

/** The id of the Pages system folder of the open workspace. */
async function pagesFolder(page: Page): Promise<string> {
  const { token: auth, workspace } = await session(page);
  const response = await page.request.get("/api/collections/items/records", { headers: { Authorization: auth }, params: { filter: `workspace = '${workspace}' && system = 'pages'`, fields: "id" } });
  return ((await response.json()) as { items: Array<{ id: string }> }).items[0]?.id ?? "";
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 960 } });

  test("the Pages tree's +, Enter and typing at once: the new page is open, its title is what was typed, and no toast took the focus", async ({ page }) => {
    await openSignedIn(page, "/pages");
    const parent = await createItem(page, { type: "page", name: `E2E Quotes ${token}.dpage`, parent: await pagesFolder(page) });
    await page.goto("/pages");
    const row = page.getByRole("treeitem", { name: new RegExp(`E2E Quotes ${token}`) });
    await expect(row).toBeVisible({ timeout: TIMEOUTS.navigation });
    // Any focus a toast takes, from now on, is recorded.
    await page.evaluate(() => {
      const w = window as unknown as { toastFocused: boolean };
      w.toastFocused = false;
      document.addEventListener("focusin", (event) => {
        if (event.target instanceof Element && event.target.closest('[data-testid="toast"]')) w.toastFocused = true;
      });
    });
    await row.hover();
    await page.getByRole("button", { name: `Add subpage to E2E Quotes ${token}`, includeHidden: true }).click();
    await expect(page.getByRole("dialog", { name: "Add" }).getByTestId("create-main")).toBeFocused();

    // Enter, then the name at once: the keys do not wait for the page to open.
    await page.keyboard.press("Enter");
    await page.keyboard.type("Quotes draft", { delay: 15 });

    const title = page.getByLabel("Page title");
    await expect(title).toBeFocused({ timeout: 15_000 });
    await expect(title).toHaveValue("Quotes draft");
    await expect(page).not.toHaveURL(new RegExp(`/i/${parent}$`));
    // A page that opens at once is not announced on the desktop: the page itself says where it is.
    await expect(page.getByTestId("toast").filter({ hasText: "added" })).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { toastFocused: boolean }).toastFocused)).toBe(false);
    await expect(page.locator('[data-testid="toast"] :focus')).toHaveCount(0);
  });
});
