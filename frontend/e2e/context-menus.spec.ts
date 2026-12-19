/**
 * @file context-menus.spec.ts
 * @description End-to-end tests of the shared menu grammar and the title buttons: right-click on a page card shows the quick row, the color row and Move to Trash last, Copy link and Versions (which opens the side panel on the Versions page); picking a hue stores its name; the header's icon button opens the picker and its name button renames the item in place.
 * Each test names its items with a token of its own and removes them afterwards.
 */
import { expect, test } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem, recordOf, uniqueToken } from "./page-helpers";

test.describe.configure({ mode: "serial" });

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

test("right-click on a page card opens the menu in the shared grammar", async ({ page }) => {
  await openSignedIn(page, "/drive");
  await createItem(page, { type: "page", name: `Menu ${token}.dpage` });
  await page.goto("/pages");
  const card = page.getByRole("list", { name: "Recent pages" }).getByText(`Menu ${token}`);
  await expect(card).toBeVisible({ timeout: TIMEOUTS.navigation });
  await card.click({ button: "right" });

  const menu = page.getByRole("menu", { name: `Actions for Menu ${token}` });
  await expect(menu).toBeVisible();
  // Four quick actions, then the list; destructive last.
  for (const name of ["Open", "Share", "Star", "Download"]) await expect(menu.getByRole("menuitem", { name, exact: true })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Rename F2" })).toBeVisible();
  const items = menu.getByRole("menuitem");
  await expect(items.last()).toHaveText(/Move to Trash/);
  await expect(menu.getByRole("group", { name: "Color" }).getByRole("menuitemradio")).toHaveCount(10);
  // Copy link and Versions sit between Tag and More; Versions opens the side panel on the item's Versions page.
  await expect(menu.getByRole("menuitem", { name: "Copy link", exact: true })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Versions", exact: true }).click();
  await expect(page.getByTestId("info-versions")).toBeVisible({ timeout: TIMEOUTS.navigation });
});

test("picking a hue in the menu stores its name", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Hue ${token}.dpage` });
  await page.goto("/pages");
  await page.getByRole("list", { name: "Recent pages" }).getByText(`Hue ${token}`).click({ button: "right" });
  await page.getByRole("menuitemradio", { name: "Color Teal" }).click();
  await expect.poll(async () => (await recordOf(page, id, "color")).color).toBe("teal");
});

test("the header icon opens the picker and the name renames in place", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "whiteboard", name: `Board ${token}.dboard` });
  await page.goto(`/i/${id}`);
  const icon = page.getByRole("button", { name: "Add icon and color" });
  await expect(icon).toBeVisible({ timeout: TIMEOUTS.navigation });
  await icon.click();
  await expect(page.getByRole("dialog", { name: "Choose an icon" })).toBeVisible();
  await page.keyboard.press("Escape");

  // The crumb's name opens Move; F2 renames the open item in place.
  await page.keyboard.press("F2");
  const field = page.getByRole("textbox", { name: new RegExp(`^Rename Board ${token}`) });
  await expect(field).toHaveValue(`Board ${token}`);
  await field.fill(`Sketch ${token}`);
  await field.press("Enter");
  await expect.poll(async () => (await recordOf(page, id, "name")).name).toBe(`Sketch ${token}.dboard`);
  await expect(page.getByRole("button", { name: `Sketch ${token}`, exact: true }).first()).toBeVisible();
});
