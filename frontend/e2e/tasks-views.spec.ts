/**
 * @file tasks-views.spec.ts
 * @description End-to-end tests of the two Tasks views every person starts with ("Due this week" and "Waiting on me"): the pane lists them first under Views and has no Smart folders section, and each view opens the right tasks. "Waiting on me" filters by the `me` token, so it holds in any workspace.
 * Every list and task is named "E2E-TV ..." and removed when the test ends.
 */
import { expect, test } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import { cleanUp, createList, createTask, isoDay, openApp } from "./tasks-helpers";

test.describe.configure({ mode: "serial" });

test.afterEach(async ({ page }) => {
  await cleanUp(page, "E2E-TV ");
});

test("the pane lists Due this week and Waiting on me first under Views, with no Smart folders section, and each opens the right tasks", async ({ page }) => {
  await openApp(page, "/tasks/all");
  const me = await page.evaluate(() => (JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as { record?: { id?: string } }).record?.id ?? "");
  const list = await createList(page, "E2E-TV list.dtasks");
  await createTask(page, { list, title: "E2E-TV due today", dueDate: isoDay(0), completed: false });
  await createTask(page, { list, title: "E2E-TV due far away", dueDate: isoDay(60), completed: false });
  await createTask(page, { list, title: "E2E-TV mine", assignee: me, completed: false });
  await page.reload();

  const pane = page.getByRole("complementary").first();
  const views = pane.getByRole("tree", { name: "Saved views" });
  await expect(views).toBeVisible({ timeout: TIMEOUTS.login });
  const names = await views.getByRole("treeitem").allTextContents();
  expect(names[0]).toContain("Due this week");
  expect(names[1]).toContain("Waiting on me");
  await expect(pane.getByText("Smart folders")).toHaveCount(0);

  const main = page.getByRole("main");
  await views.getByRole("treeitem", { name: /Due this week/ }).click();
  await expect(main.getByText("E2E-TV due today")).toBeVisible({ timeout: TIMEOUTS.login });
  await expect(main.getByText("E2E-TV due far away")).toHaveCount(0);
  await expect(main.getByText("E2E-TV mine")).toHaveCount(0);

  await views.getByRole("treeitem", { name: /Waiting on me/ }).click();
  await expect(main.getByText("E2E-TV mine")).toBeVisible({ timeout: TIMEOUTS.login });
  await expect(main.getByText("E2E-TV due today")).toHaveCount(0);
});
