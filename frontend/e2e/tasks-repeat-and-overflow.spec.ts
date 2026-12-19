/**
 * @file tasks-repeat-and-overflow.spec.ts
 * @description End-to-end tests of Tasks: the Today timeline folds a busy stretch into a "+N" that lists the hidden blocks, quick add reads "every tue" and adds on Enter after a #list token, "Add repeat" works on a task with no date and gives it one, and on a phone the tick circle can be hit 20 px off its centre.
 *
 * Each test makes its own "E2E-M ..." lists and tasks through the record API and removes them when it is done.
 */
import { expect, test } from "@playwright/test";
import {
  cleanUp,
  createList,
  createTask,
  isoDay,
  openApp,
  synced,
  tasksNamed,
} from "./tasks-helpers";

test.describe.configure({ mode: "serial" });

test.afterEach(async ({ page }) => {
  await cleanUp(page, "E2E-M ");
});

test("a busy stretch of the timeline shows a lane of blocks and, in the second lane, a +N that lists the rest", async ({
  page,
}) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-M Busy list");
  for (const n of [1, 2, 3, 4, 5, 6])
    await createTask(page, {
      list,
      title: `E2E-M block ${n}`,
      dueDate: isoDay(0),
      dueTime: 14 * 60,
      durationMinutes: 90,
    });
  await page.reload();
  await synced(page);
  await expect(
    page.getByTestId("agenda-block").filter({ hasText: "E2E-M block" }),
  ).toHaveCount(1);
  const more = page.getByTestId("agenda-more");
  await expect(more).toHaveText("+5");
  await more.click();
  const menu = page.getByRole("menu", { name: "More tasks at this time" });
  await expect(menu.getByRole("menuitem")).toHaveCount(5);
  await menu.getByRole("menuitem").first().click();
  await expect(
    page.getByRole("complementary").or(page.getByRole("dialog")).first(),
  ).toBeVisible();
});

test("quick add reads every tue as a repeat and Enter adds after a #list token", async ({
  page,
}) => {
  await openApp(page, "/tasks/inbox");
  await createList(page, "E2E-M Home list");
  await page.reload();
  await synced(page);
  const field = page.getByRole("combobox", { name: /task/i }).first();
  await field.click();
  await field.fill("E2E-M bins out every tue ");
  await expect(
    page.getByTestId("quick-chip").filter({ hasText: /Weekly on Tue/ }),
  ).toBeVisible();
  await field.press("Enter");
  await expect
    .poll(async () => (await tasksNamed(page, "E2E-M bins out")).length)
    .toBe(1);
  const [bins] = await tasksNamed(page, "E2E-M bins out");
  expect(new Date(`${bins?.dueDate.slice(0, 10)}T12:00:00`).getDay()).toBe(2);

  // One Enter after #e2e-m (a list) adds the task; it does not stop at the suggestion.
  await field.fill("E2E-M water plants #e2e-m-home");
  await expect(
    page.getByRole("listbox", { name: "Suggestions" }),
  ).toBeVisible();
  await field.press("Enter");
  await expect
    .poll(async () => (await tasksNamed(page, "E2E-M water plants")).length)
    .toBe(1);
});

test("Add repeat works on a task with no date and gives it one", async ({
  page,
}) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-M Repeat list");
  await createTask(page, { list, title: "E2E-M undated" });
  await page.reload();
  await synced(page);
  await openApp(page, "/tasks/all");
  await page
    .getByTestId("task-row")
    .filter({ hasText: "E2E-M undated" })
    .getByRole("button", { name: /^E2E-M undated/ })
    .click();
  await page.getByRole("button", { name: "Add repeat" }).click();
  await page.getByText("Daily", { exact: true }).click();
  await expect
    .poll(async () =>
      (await tasksNamed(page, "E2E-M undated"))[0]?.dueDate.slice(0, 10),
    )
    .toBe(isoDay(0));
});

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("the tick circle can be hit 20 px off its centre", async ({ page }) => {
    await page.goto("/tasks/all");
    await expect(page.getByRole("main")).toBeVisible();
    const list = await createList(page, "E2E-M Phone list");
    await createTask(page, {
      list,
      title: "E2E-M phone tick",
      dueDate: isoDay(0),
    });
    await page.reload();
    const row = page
      .getByTestId("task-row")
      .filter({ hasText: "E2E-M phone tick" });
    await expect(row).toBeVisible({ timeout: 20_000 });
    const box = await row.getByRole("checkbox").boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    for (const [dx, dy] of [
      [-20, 0],
      [20, 0],
      [0, -20],
      [0, 20],
    ] as const) {
      const hit = await page.evaluate(
        ([x, y]) =>
          document
            .elementFromPoint(x ?? 0, y ?? 0)
            ?.closest("[role=checkbox]") !== null,
        [cx + dx, cy + dy],
      );
      expect(hit, `offset ${dx},${dy}`).toBe(true);
    }
  });
});
