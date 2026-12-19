/**
 * @file tasks-sorting-and-bulk.spec.ts
 * @description End-to-end tests of Tasks: High first in a priority sort, the bulk Tag picker as a popover that leaves the selection alone, Ctrl+A and Escape, quick add saying where a task went (with Show and Undo), "Save as view" focusing its name field and surviving an instant reload, a multi-word #list in quick add, "Reschedule slipped", the 44 px tick on a phone, and the phone's "from earlier" row on one line.
 *
 * Each test makes its own "E2E-P ..." lists and tasks and removes them when it is done.
 */
import { expect, test, type Page } from "@playwright/test";
import { cleanUp, createList, createTask, isoDay, openApp, synced } from "./tasks-helpers";

test.describe.configure({ mode: "serial" });

test.afterEach(async ({ page }) => {
  await cleanUp(page, "E2E-P ");
});

const row = (page: Page, title: string) => page.getByTestId("task-row").filter({ hasText: title });

test("All tasks sorts High first and puts tasks without a priority last", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-P prio");
  await createTask(page, { list, title: "E2E-P none" });
  await createTask(page, { list, title: "E2E-P low", priority: "Low" });
  await createTask(page, { list, title: "E2E-P high", priority: "High" });
  await page.reload();
  await synced(page);
  await page.goto("/tasks/all");
  await expect(row(page, "E2E-P ")).toHaveCount(3);
  const titles = await page.getByTestId("task-row").filter({ hasText: "E2E-P " }).allInnerTexts();
  const order = titles.map((t) => t.split("\n")[0]);
  expect(order).toEqual(["E2E-P high", "E2E-P low", "E2E-P none"]);
  // The group header names the list without its extension.
  await expect(page.getByRole("heading", { level: 2, name: /E2E-P prio/ })).not.toContainText(".dtasks");
});

test("the bulk Tag picker is a popover, the selection survives a change, Escape lets go, Ctrl+A selects all", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-P bulk");
  await createTask(page, { list, title: "E2E-P one" });
  await createTask(page, { list, title: "E2E-P two" });
  await page.reload();
  await synced(page);
  await page.goto("/tasks/all");
  await row(page, "E2E-P one").getByRole("button", { name: /^E2E-P one/ }).click({ modifiers: ["Control"] });
  await row(page, "E2E-P two").getByRole("button", { name: /^E2E-P two/ }).click({ modifiers: ["Control"] });
  const pill = page.getByTestId("task-selection-pill");
  await pill.getByRole("button", { name: "Tag", exact: true }).click();
  await expect(page.getByTestId("menu-sheet")).toHaveCount(0);
  const panel = page.locator("[data-floating-panel]");
  expect((await panel.boundingBox())?.width).toBeLessThan(400);
  await page.getByPlaceholder("Find or create a tag").fill("e2e-p-tag");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Tagged 2 tasks")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pill).toBeVisible();
  await expect(page.locator('[data-testid="task-select"][aria-pressed="true"]')).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(pill).toHaveCount(0);
  await page.locator("body").click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("Control+a");
  await expect(pill).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pill).toHaveCount(0);
});

test("quick add says where a task landed when it is out of view, and Undo takes it back", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-P away");
  await synced(page);
  await page.reload();
  await synced(page);
  await expect(page.getByRole("treeitem", { name: /E2E-P away/ })).toBeVisible();
  await page.getByLabel("Add a task").first().pressSequentially("E2E-P far task #E2E-P-away 2030-01-10 ");
  await page.keyboard.press("Enter");
  const toast = page.getByText(/Added to E2E-P away/);
  await expect(toast).toBeVisible();
  await expect(page.getByRole("button", { name: "Show", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(async () => (await page.request.get(`/api/collections/tasks/records?filter=${encodeURIComponent(`title ~ 'E2E-P far task' && list = '${list}'`)}`, { headers: { Authorization: await page.evaluate(() => (JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as { token?: string }).token ?? "") } })).json().then((j: { items: unknown[] }) => j.items.length)).toBe(0);
});

test("Save as view focuses its name field and the view is still there after an instant reload", async ({ page }) => {
  await openApp(page, "/tasks/all");
  await page.getByRole("button", { name: /^Filter/ }).click();
  await page.getByRole("menu").getByText("This week", { exact: true }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Save as view" }).click();
  await expect(page.getByLabel("Name of the view")).toBeFocused();
  await page.keyboard.type("E2E-P instant");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Saved view E2E-P instant" })).toBeVisible();
  // No waiting for the push: the copy kept on this device is marked unsent and wins over the server's older list.
  await page.reload();
  await synced(page);
  await expect(page.getByRole("treeitem", { name: /E2E-P instant/ })).toBeVisible();
  await page.getByRole("treeitem", { name: /E2E-P instant/ }).click();
  await page.getByRole("button", { name: "Saved view E2E-P instant" }).click();
  await page.getByRole("button", { name: "Delete view" }).click();
});

test("a list name of several words is read from the quick-add line", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-P Q1 roadmap");
  await synced(page);
  await page.reload();
  await synced(page);
  await page.getByLabel("Add a task").first().fill("E2E-P plan #E2E-P Q1 roadmap ");
  await expect(page.getByText(/Lands in/)).toContainText("E2E-P Q1 roadmap");
  expect(list).not.toBe("");
});

test("Reschedule slipped selects the week's slipped tasks and opens the Due picker", async ({ page }) => {
  await openApp(page, "/tasks/upcoming");
  const monday = isoDay(-new Date().getDay() + 1);
  test.skip(monday >= isoDay(0), "No passed day of this week yet (it is Monday)");
  const list = await createList(page, "E2E-P slipped");
  await createTask(page, { list, title: "E2E-P slipped one", dueDate: monday });
  await page.reload();
  await synced(page);
  await page.getByTestId("reschedule-slipped").click();
  await expect(page.getByTestId("task-selection-pill")).toBeVisible();
  await expect(page.locator("[data-floating-panel]")).toContainText("Tomorrow");
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the tick circle can be hit 20 px from its centre, and the \"from earlier\" row keeps its count on one line", async ({ page }) => {
    await page.goto("/tasks/inbox");
    await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
    const list = await createList(page, "E2E-P phone");
    await createTask(page, { list, title: "E2E-P tick me", dueDate: isoDay(-2) });
    await page.goto("/tasks/all");
    await expect(page.getByRole("checkbox", { name: "Complete “E2E-P tick me”" })).toBeVisible({ timeout: 15_000 });
    const reach = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[role="checkbox"][aria-label="Complete “E2E-P tick me”"]');
      if (!el) return null;
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      const cx = r.x + r.width / 2;
      const cy = r.y + r.height / 2;
      return [[-20, 0], [20, 0], [0, -20], [0, 20]].map(([dx = 0, dy = 0]) => el.contains(document.elementFromPoint(cx + dx, cy + dy)));
    });
    expect(reach).toEqual([true, true, true, true]);
    await page.goto("/tasks/today", { waitUntil: "load" });
    // The overdue tasks are one 44 px row at the top of the list: its count stays on one line beside Move all to today.
    const strip = page.locator('section[aria-label="From earlier"]');
    const count = strip.getByText(/^\d+ from earlier$/);
    await expect(count).toBeVisible({ timeout: 15_000 });
    const box = await count.boundingBox();
    expect(box?.width).toBeGreaterThan(60);
    expect(box?.height).toBeLessThan(30);
    expect((await strip.boundingBox())?.height ?? 99).toBeLessThanOrEqual(48);
    await expect(strip.getByRole("button", { name: "Move all to today" })).toBeVisible();
  });
});
