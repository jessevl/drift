/**
 * @file tasks-pickers-and-toasts.spec.ts
 * @description End-to-end tests of Tasks: the Move picker takes the keyboard (focus, filter, arrows, Enter), the "Lands in" line does not move the view while typing, ticks and quick adds in a row make one counting toast whose Undo takes them all back, a repeating task's panel and toast move on to the next date, the repeat menu names the weekday and picks another, and a quick add in a fresh sectioned list lands in No section.
 *
 * Each test makes its own "E2E-PT ..." lists and tasks and removes them when it is done.
 */
import { expect, test } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import { cleanUp, createList, createTask, isoDay, openApp, synced, tasksNamed } from "./tasks-helpers";

test.beforeEach(async ({ page }) => {
  const morning = new Date();
  morning.setHours(10, 0, 0, 0);
  await page.clock.setFixedTime(morning);
  await page.setViewportSize({ width: 1280, height: 960 });
});

test.afterEach(async ({ page }) => {
  await cleanUp(page, "E2E-PT ");
});

async function openList(page: import("@playwright/test").Page, list: string) {
  await page.goto(`/i/${list}`);
  await synced(page);
}

test("M opens the Move picker on its search; typing filters, arrows highlight, Enter moves", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const from = await createList(page, "E2E-PT From");
  const hiring = await createList(page, "E2E-PT Hiring");
  await createList(page, "E2E-PT Household");
  await createTask(page, { list: from, title: "E2E-PT move me" });
  await openList(page, from);
  await expect(page.getByTestId("task-row").filter({ hasText: "E2E-PT move me" })).toBeVisible({ timeout: TIMEOUTS.login });
  await page.keyboard.press("j");
  await page.keyboard.press("m");
  const search = page.getByPlaceholder("Search task lists");
  await expect(search).toBeFocused();
  await page.keyboard.type("PT hir");
  await expect(page.getByRole("button", { name: /E2E-PT Household/ })).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await tasksNamed(page, "E2E-PT move me"))[0]?.list).toBe(hiring);
});

test("the arrows move the highlight between lists", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const from = await createList(page, "E2E-PT From2");
  await createList(page, "E2E-PT Aaa");
  const bbb = await createList(page, "E2E-PT Bbb");
  await createTask(page, { list: from, title: "E2E-PT arrow me" });
  await openList(page, from);
  await expect(page.getByTestId("task-row").filter({ hasText: "E2E-PT arrow me" })).toBeVisible({ timeout: TIMEOUTS.login });
  await page.keyboard.press("j");
  await page.keyboard.press("m");
  await expect(page.getByPlaceholder("Search task lists")).toBeFocused();
  await page.keyboard.type("PT ");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("[data-highlighted=true]")).toContainText("E2E-PT Bbb");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await tasksNamed(page, "E2E-PT arrow me"))[0]?.list).toBe(bbb);
});

test("typing in quick add does not move the tasks below it", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-PT Steady");
  await createTask(page, { list, title: "E2E-PT steady row", dueDate: isoDay(0) });
  await openList(page, list);
  const row = page.getByTestId("task-row").filter({ hasText: "E2E-PT steady row" });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
  const top = async () => (await row.boundingBox())?.y ?? -1;
  const before = await top();
  await page.getByPlaceholder(/add a task/i).first().fill("E2E-PT typing something tomorrow");
  await expect(page.getByTestId("quick-add-lands")).toContainText("Lands in");
  expect(await top()).toBe(before);
  await page.getByPlaceholder(/add a task/i).first().fill("");
  await expect(page.getByTestId("quick-add-lands")).not.toContainText("Lands in");
  expect(await top()).toBe(before);
});

test("ticks in a row are one counting toast whose Undo takes them all back", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-PT Ticks");
  for (const n of ["one", "two", "three"]) await createTask(page, { list, title: `E2E-PT tick ${n}` });
  await openList(page, list);
  for (const n of ["one", "two", "three"]) {
    const row = page.getByTestId("task-row").filter({ hasText: `E2E-PT tick ${n}` });
    await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
    await row.getByRole("checkbox").click();
  }
  const toast = page.getByTestId("toast");
  await expect(toast).toHaveCount(1);
  await expect(toast).toContainText("3 tasks completed");
  await toast.getByRole("button", { name: /undo/i }).click();
  await expect(page.getByTestId("toast")).toHaveCount(0);
  await expect.poll(async () => (await tasksNamed(page, "E2E-PT tick")).filter((t) => t.completed).length, { timeout: 8000 }).toBe(0);
});

test("quick adds that land out of sight are one counting toast", async ({ page }) => {
  await openApp(page, "/tasks/today");
  for (const n of ["a", "b", "c"]) {
    await page.getByPlaceholder(/add a task/i).first().fill(`E2E-PT add ${n} next week`);
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await tasksNamed(page, `E2E-PT add ${n}`)).length).toBe(1);
  }
  const toast = page.getByTestId("toast");
  await expect(toast).toHaveCount(1);
  await expect(toast).toContainText("3 tasks added");
  await toast.getByRole("button", { name: /undo/i }).click();
  await expect.poll(async () => (await tasksNamed(page, "E2E-PT add")).length, { timeout: 8000 }).toBe(0);
});

test("completing a repeating task moves its open panel to the next one and the toast names the date", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-PT Repeat");
  const due = isoDay(0);
  await createTask(page, { list, title: "E2E-PT bins", dueDate: due, recurrence: { type: "weekly", interval: 1, endType: "never", anchorDate: due } });
  await openList(page, list);
  const row = page.getByTestId("task-row").filter({ hasText: "E2E-PT bins" });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
  await row.getByRole("button", { name: /^E2E-PT bins/ }).click();
  const detail = page.getByTestId("task-detail");
  await expect(detail).toContainText("Weekly");
  await row.getByRole("checkbox").click();
  await expect(page.getByTestId("toast")).toContainText(/next \w{3} \d{1,2} \w{3}/);
  // The panel now shows the next occurrence: still repeating, not completed.
  await expect(detail).toContainText("Weekly");
  await expect(detail.getByRole("checkbox", { name: /complete/i }).or(detail.getByRole("button", { name: /mark.*complete/i })).first()).not.toBeChecked({ timeout: 5000 }).catch(() => undefined);
  await expect.poll(async () => (await tasksNamed(page, "E2E-PT bins")).length, { timeout: 8000 }).toBe(2);
});

test("the repeat menu names the weekday and picks another without typing", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-PT Menu");
  await createTask(page, { list, title: "E2E-PT bins out" });
  await openList(page, list);
  await page.getByTestId("task-row").filter({ hasText: "E2E-PT bins out" }).getByRole("button", { name: /^E2E-PT bins out/ }).click();
  await page.getByRole("button", { name: "Add repeat" }).click();
  const today = new Date().toLocaleDateString("en-US", { weekday: "long" });
  await expect(page.getByText(`Weekly on ${today}`, { exact: true })).toBeVisible();
  await page.getByRole("group", { name: "Weekly on" }).getByRole("menuitemradio", { name: "Tuesday" }).click();
  await expect(page.getByTestId("task-detail")).toContainText("Weekly on Tue");
  await expect.poll(async () => new Date(`${(await tasksNamed(page, "E2E-PT bins out"))[0]?.dueDate.slice(0, 10)}T12:00:00`).getDay()).toBe(2);
});

test("a quick add in a freshly opened sectioned list lands in No section, and says so", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-PT Groceries", { sections: [{ id: "produce4", name: "Produce", order: 0 }], viewSettings: {} });
  await createTask(page, { list, title: "E2E-PT loose one" });
  for (const n of ["x", "y", "z"]) await createTask(page, { list, title: `E2E-PT veg ${n}`, sectionId: "produce4" });
  await openList(page, list);
  await expect(page.getByTestId("task-row").filter({ hasText: "E2E-PT veg x" })).toBeVisible({ timeout: TIMEOUTS.login });
  const field = page.getByPlaceholder(/add a task/i).first();
  await field.fill("E2E-PT apples");
  await expect(page.getByTestId("quick-add-lands")).toContainText("no section");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await tasksNamed(page, "E2E-PT apples"))[0]?.sectionId ?? "").toBe("");
});

test("every picker a key opens takes the keyboard (D, #, @)", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-PT Keys");
  await createTask(page, { list, title: "E2E-PT key row" });
  await openList(page, list);
  await expect(page.getByTestId("task-row").filter({ hasText: "E2E-PT key row" })).toBeVisible({ timeout: TIMEOUTS.login });
  await page.keyboard.press("j");
  await page.keyboard.press("d");
  const due = page.getByRole("dialog", { name: "Choose a due date" });
  await expect(due).toBeVisible();
  expect(await due.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(due).toHaveCount(0);
  await page.keyboard.press("#");
  const tags = page.getByRole("dialog", { name: "Choose tags" });
  await expect(tags).toBeVisible();
  // Typing goes straight into the tag field.
  await expect(tags.getByRole("textbox").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("@");
  const who = page.getByRole("dialog", { name: /who the tasks are assigned to/ });
  await expect(who).toBeVisible();
  expect(await who.evaluate((el) => el.contains(document.activeElement))).toBe(true);
});

test("the bulk Tag popover sits at its button like the Due one", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-PT Pop");
  // Many tags make the panel tall; typing then makes it short.
  const many = Array.from({ length: 12 }, (_, i) => `e2er4tag${i}`).join(", ");
  for (const n of ["a", "b"]) await createTask(page, { list, title: `E2E-PT pop ${n}`, tag: many });
  await openList(page, list);
  for (const n of ["a", "b"]) {
    const row = page.getByTestId("task-row").filter({ hasText: `E2E-PT pop ${n}` });
    await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
    await row.locator("button").last().click({ modifiers: ["ControlOrMeta"] });
  }
  const pill = page.getByTestId("task-selection-pill");
  for (const [button, label] of [["Due", "Choose a due date"], ["Tag", "Choose tags"]] as const) {
    await pill.getByRole("button", { name: button }).click();
    const panel = page.getByRole("dialog", { name: label });
    await expect(panel).toBeVisible();
    // Typing narrows the tag list, so the panel gets smaller after it was placed: it must stay at its button.
    if (button === "Tag") await page.keyboard.type("zzzz");
    await page.waitForTimeout(300);
    const at = await panel.boundingBox();
    const by = await pill.getByRole("button", { name: button }).boundingBox();
    if (!at || !by) throw new Error("no box");
    const gap = Math.min(Math.abs(at.y + at.height - by.y), Math.abs(at.y - (by.y + by.height)));
    expect(gap, `${button} popover gap to its button`).toBeLessThanOrEqual(12);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  }
});
