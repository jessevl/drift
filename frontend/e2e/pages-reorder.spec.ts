/**
 * @file pages-reorder.spec.ts
 * @description Reordering one page among siblings writes only that page (and the siblings it pushed past): a sibling that stayed in place keeps its Edited time, so Recent is not reshuffled.
 */
import { expect, test } from "@playwright/test";
import { cleanUp, createItem, openPage, recordOf, uniqueToken } from "./page-helpers";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

test("moving a page up one place leaves the siblings above it with the Edited time they had", async ({ page }) => {
  await openPage(page, `Reorder host ${token}`);
  const ids: string[] = [];
  for (const name of ["Alpha", "Bravo", "Charlie", "Delta"]) ids.push(await createItem(page, { type: "page", name: `${name} ${token}.dpage` }));
  const before = await Promise.all(ids.map((id) => recordOf(page, id, "updated")));
  await page.waitForTimeout(1100);
  await page.goto("/pages");
  const row = (name: string) => page.getByRole("tree", { name: "Pages" }).getByRole("treeitem", { name: new RegExp(`^${name} ${token}`) });
  await expect(row("Alpha")).toBeVisible({ timeout: 20_000 });
  // Alt+Up moves the focused page one place up (Move up); every sibling still has the default order, so the move has no room.
  await row("Delta").focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(async () => (await recordOf(page, ids[3] as string, "order")).order, { timeout: 10_000 }).not.toBe(0);
  const after = await Promise.all(ids.map((id) => recordOf(page, id, "updated")));
  // Alpha and Bravo stayed where they were: untouched.
  expect(after[0]).toEqual(before[0]);
  expect(after[1]).toEqual(before[1]);
});
