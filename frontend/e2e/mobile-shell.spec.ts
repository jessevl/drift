/**
 * @file mobile-shell.spec.ts
 * @description End-to-end tests of the phone shell at 390×844: the stage fits the screen (so it scrolls), the labelled tab bar with the create button in the middle and the Spaces sheet, the large folder title, the swipe tray on a row (Star, Move, Delete) and the … action sheet that reaches the same actions without a gesture.
 *
 * Makes its own "E2E-P ..." folder and removes it afterwards.
 */
import { devices, expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem } from "./page-helpers";

const { defaultBrowserType: _browser, ...IPHONE } = devices["iPhone 13"];
void _browser;
test.use({ ...IPHONE, viewport: { width: 390, height: 844 } });
test.describe.configure({ mode: "serial" });

const PREFIX = "E2E-P ";
const FILE = "Floor plan v3.pdf";

async function seed(page: Page): Promise<string> {
  await openSignedIn(page, "/drive");
  const folder = await createItem(page, { type: "folder", name: `${PREFIX}Renovation` });
  await createItem(page, { type: "file", name: FILE, parent: folder });
  await createItem(page, { type: "file", name: "Measurements.xlsx", parent: folder });
  return folder;
}

/** A finger drag across the row, through the browser's touch input. */
async function swipeLeft(page: Page, name: string) {
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.navigation });
  const box = await row.boundingBox();
  if (!box) throw new Error("row has no box");
  const y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", x: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
  const from = box.x + box.width - 40;
  await send("touchStart", from);
  for (const step of [20, 60, 100, 150, 200]) await send("touchMove", from - step);
  await send("touchEnd", from - 200);
}

test.describe("Phone shell", () => {
  test("the stage fits the screen, so its content scrolls", async ({ page }) => {
    await openSignedIn(page, "/");
    const main = page.locator("main#main");
    await expect(main).toBeVisible({ timeout: TIMEOUTS.navigation });
    // Without min-h-0 the stage grew to its content inside the overflow-hidden root, and no page scrolled on a phone.
    const box = await main.boundingBox();
    expect(box?.height ?? Infinity).toBeLessThanOrEqual(844);
  });

  let folder = "";

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("drift-pwa-install-dismissed", new Date().toISOString());
    });
    folder = await seed(page);
    await page.goto(`/drive/f/${folder}`);
  });

  test.afterEach(async ({ page }) => {
    await cleanUp(page, PREFIX);
  });

  test("the tab bar is labelled, with create in the middle and the other views under Spaces", async ({ page }) => {
    const bar = page.getByRole("navigation", { name: "Views" });
    await expect(bar.getByRole("link", { name: "Drive" })).toHaveAttribute("aria-current", "page");
    await expect(bar.getByRole("link", { name: "Pages" })).toBeVisible();
    await expect(bar.getByRole("link", { name: "Tasks" })).toBeVisible();

    const pages = await bar.getByRole("link", { name: "Pages" }).boundingBox();
    const create = await bar.getByRole("button", { name: "Add" }).boundingBox();
    const tasks = await bar.getByRole("link", { name: "Tasks" }).boundingBox();
    expect(pages && create && tasks && pages.x < create.x && create.x < tasks.x).toBe(true);

    await bar.getByRole("button", { name: "Spaces" }).click();
    const sheet = page.getByRole("menu", { name: "More views" });
    await expect(sheet.getByRole("menuitem")).toHaveText(["Whiteboards", "Bases", "Search"]);
    await sheet.getByRole("menuitem", { name: "Bases" }).click();
    await expect(page).toHaveURL(/\/bases/);
  });

  test("the Drive's title is the Files | Photos switch: one tap to each, Drive lit throughout, no switch inside a folder", async ({ page }) => {
    const bar = page.getByRole("navigation", { name: "Views" });
    // A folder has a back button and its own name in the bar.
    await expect(page.getByTestId("phone-title")).toHaveText(`${PREFIX}Renovation`);
    await expect(page.getByTestId("drive-switch")).toHaveCount(0);
    await page.goto("/drive");
    const files = page.getByTestId("drive-switch").getByRole("button", { name: "Files" });
    const photos = page.getByTestId("drive-switch").getByRole("button", { name: "Photos" });
    await expect(files).toHaveAttribute("aria-pressed", "true");
    await photos.click();
    await expect(page).toHaveURL(/\/drive\/photos$/);
    await expect(photos).toHaveAttribute("aria-pressed", "true");
    await expect(bar.getByRole("link", { name: "Drive" })).toHaveAttribute("aria-current", "page");
    await files.click();
    await expect(page).toHaveURL(/\/drive$/);
    await expect(files).toHaveAttribute("aria-pressed", "true");
  });

  test("the line under the bar counts the items, and its View sheet changes the sort and shows one type, whose name the button then says", async ({ page }) => {
    const count = page.getByTestId("phone-list-count");
    await expect(count).toHaveText("2 items");
    const view = page.getByTestId("phone-view");
    await view.click();
    const sheet = page.getByRole("dialog", { name: "View options" });
    await sheet.getByRole("group", { name: "Sort by" }).getByRole("button", { name: /^Size/ }).click();
    await expect(view).toHaveText("Size");
    await sheet.getByRole("group", { name: "Show", exact: true }).getByRole("button", { name: /^Files/ }).click();
    await sheet.getByRole("button", { name: "Done" }).click();
    await expect(sheet).toBeHidden();
    await expect(view).toHaveText("Files");
    await expect(count).toHaveText(/^\d of 2 items$/);
  });

  test("a swipe opens the Star, Move and Delete tray, and the … sheet offers the same actions", async ({ page }) => {
    await swipeLeft(page, FILE);
    const row = page.getByRole("row").filter({ hasText: FILE });
    await expect(row.getByRole("button", { name: "Star" })).toBeVisible();
    await expect(row.getByRole("button", { name: "Move" })).toBeVisible();
    await expect(row.getByRole("button", { name: "Delete" })).toBeVisible();
    await row.getByRole("button", { name: "Star" }).click();
    await expect(row.getByRole("button", { name: "Unstar", includeHidden: true })).toBeAttached();

    await row.getByRole("button", { name: `Actions for ${FILE}` }).click();
    const sheet = page.getByTestId("menu-sheet");
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText(FILE);
    await expect(sheet.getByRole("menuitem", { name: /^Move to…/ })).toBeVisible();
    await expect(sheet.getByRole("menuitem", { name: /Delete|Move to Trash/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  });
});
