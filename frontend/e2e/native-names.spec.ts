/**
 * @file native-names.spec.ts
 * @description End-to-end test of native names: native item types hide their extension everywhere outside Drive's file views (page title, tree row, crumb, task list heading, @ link card) while Drive's list still shows it dimmed.
 *
 * Each test names its items with a token of its own and removes them afterwards.
 */
import { expect, test } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem, openPage, uniqueToken } from "./page-helpers";
import { createList } from "./tasks-helpers";

test.describe.configure({ mode: "serial" });

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

test("a page title, its crumb and its tree row show no extension, and Drive's list shows it dimmed", async ({
  page,
}) => {
  const name = `Names ${token}`;
  const id = await openPage(page, name);
  await expect(page.getByTestId("page-title")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Page title" })).toHaveValue(name);
  await expect(page.getByTestId("page-title")).not.toContainText(".dpage");
  await expect(page.getByTestId("title-extension")).toHaveCount(0);

  // The docked bar's crumb names the page without the extension.
  const crumb = page.getByRole("navigation", { name: "Breadcrumb" }).first();
  await expect(crumb).toContainText(name);
  await expect(crumb).not.toContainText(".dpage");

  // The Pages tree row has no extension either.
  await openSignedIn(page, "/pages");
  const treeRow = page.getByRole("treeitem", { name: new RegExp(name) }).first();
  await expect(treeRow).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(treeRow).not.toContainText(".dpage");

  // Drive's list keeps the extension, dimmed.
  await openSignedIn(page, "/drive");
  const row = page.getByRole("row", { name: new RegExp(`Select ${name}`) });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.navigation });
  const extension = row.getByText(".dpage", { exact: true });
  await expect(extension).toBeVisible();
  await expect(extension).toHaveClass(/text-\[var\(--ink-2\)\]/);
  expect(id).not.toBe("");
});

test("a task list's heading has no extension", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const list = await createList(page, `Names list ${token}.dtasks`);
  await page.goto(`/i/${list}`);
  const heading = page.getByRole("heading", { level: 1, name: new RegExp(`Names list ${token}`) });
  await expect(heading).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(heading).not.toContainText(".dtasks");
});

test("an embedded page card shows no extension", async ({ page }) => {
  await openPage(page, `Host ${token}`);
  const target = await createItem(page, { type: "page", name: `Target ${token}.dpage` });
  expect(target).not.toBe("");
  await page.reload();
  await openSignedIn(page, "/pages");
  await expect(page.getByText(`Target ${token}`).first()).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(page.getByText(`Target ${token}.dpage`)).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the phone header names a page without its extension", async ({ page }) => {
    const name = `Phone ${token}`;
    await openPage(page, name);
    await expect(page.getByRole("textbox", { name: "Page title" })).toHaveValue(name);
    await expect(page.locator("body")).toContainText(name);
    await expect(page.getByText(`${name}.dpage`)).toHaveCount(0);
  });
});
