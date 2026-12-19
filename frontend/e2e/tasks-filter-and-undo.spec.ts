/**
 * @file tasks-filter-and-undo.spec.ts
 * @description End-to-end tests of Tasks as the steps a person takes (clicks, taps and keys; waiting only for what is on screen): the Filter menu stays open for several picks until Done, Escape or a click outside; the phone repeat menu sets "every Tuesday" with one tap on a weekday chip; Ctrl+Z (or the toast's Undo) right after a tick takes it back; Escape closes the open task and puts the focus back on its row; the phone task sheet's circle, chips and Add link are 44 px boxes.
 *
 * Each test makes its own "E2E-FU ..." lists and tasks and removes them when it is done.
 */
import { devices, expect, test, type Page } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import { cleanUp, createList, createTask, isoDay, openApp, synced, tasksNamed } from "./tasks-helpers";

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: devices["Pixel 7"].userAgent };

test.afterEach(async ({ page }) => {
  if (page.url().startsWith("http")) await cleanUp(page, "E2E-FU ");
});

/** The phone has no sidebar for openApp to wait on: open a Tasks route and wait for the session and the sync. */
async function openPhone(page: Page, path = "/tasks/inbox"): Promise<void> {
  await page.goto(path);
  await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
  await synced(page);
}

test.describe("Filter menu", () => {
  test("a due date, a priority and a tag in one open; Done closes it", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    const list = await createList(page, "E2E-FU Filters");
    await createTask(page, { list, title: "E2E-FU tagged", tag: "r7errand" });
    await page.goto("/tasks/all");
    await expect(page.getByTestId("task-row").filter({ hasText: "E2E-FU tagged" })).toBeVisible({ timeout: TIMEOUTS.login });
    await page.getByRole("button", { name: /^Filter/ }).click();
    const menu = page.getByRole("menu", { name: "Filter tasks" });
    // A priority, a tag (the tags offered are those of the tasks shown), then a date: three picks in one open.
    await menu.getByRole("menuitemcheckbox", { name: "High" }).click();
    await expect(menu).toBeVisible();
    await menu.getByRole("menuitemcheckbox", { name: "r7errand" }).click();
    await menu.getByRole("menuitemradio", { name: "This week" }).click();
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitemcheckbox", { name: "High" })).toHaveAttribute("aria-checked", "true");
    await expect(menu.getByRole("menuitemcheckbox", { name: "r7errand" })).toHaveAttribute("aria-checked", "true");
    await expect(menu.getByRole("menuitemradio", { name: "This week" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("button", { name: "Filter: 3 applied" })).toBeVisible();
    await menu.getByRole("button", { name: "Done" }).click();
    await expect(menu).toBeHidden();
  });

  test("by keyboard: arrows and Enter pick two filters, the menu stays, Escape closes it", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    await page.getByRole("button", { name: /^Filter/ }).focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu", { name: "Filter tasks" });
    await expect(menu).toBeVisible();
    // The menu opens on its first entry, Any date; the next one down is Has a due date.
    await expect(menu.getByRole("menuitemradio", { name: "Any date" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitemradio", { name: "Has a due date" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitemradio", { name: "Has a due date" })).toHaveAttribute("aria-checked", "true");
    await expect(menu.getByRole("menuitemradio", { name: "Has a due date" })).toBeFocused();
    // No due date, Overdue, This week, Next 7 days, High, Medium.
    for (let step = 0; step < 6; step += 1) await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitemcheckbox", { name: "Medium" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(menu.getByRole("menuitemcheckbox", { name: "Medium" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("button", { name: "Filter: 2 applied" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  });
});

test.describe("phone repeat", () => {
  test.use(PHONE);
  test("every Tuesday is one tap on the T chip under Weekly", async ({ page }) => {
    await openPhone(page);
    const list = await createList(page, "E2E-FU Home");
    await createTask(page, { list, title: "E2E-FU Bins out" });
    await page.goto(`/i/${list}`);
    await synced(page);
    await page.getByRole("button", { name: "E2E-FU Bins out" }).tap();
    await expect(page.getByLabel("Task title")).toHaveValue("E2E-FU Bins out", { timeout: TIMEOUTS.navigation });
    await page.getByRole("button", { name: "Add repeat" }).tap();
    await page.getByRole("group", { name: "Weekly on" }).getByRole("menuitemradio", { name: "Tuesday" }).tap();
    await expect(page.getByTestId("task-detail")).toContainText("Weekly on Tue");
    await expect(page.getByRole("group", { name: "Weekly on" })).toHaveCount(0);
    await expect.poll(async () => new Date(`${(await tasksNamed(page, "E2E-FU Bins out"))[0]?.dueDate.slice(0, 10)}T12:00:00`).getDay()).toBe(2);
  });
});

test.describe("undo the tick at once", () => {
  test("click the circle, Ctrl+Z straight away: the toast goes and the task stays open", async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    const list = await createList(page, "E2E-FU Undo desk");
    await createTask(page, { list, title: "E2E-FU undo click" });
    await page.goto(`/i/${list}`);
    await synced(page);
    await page.getByRole("checkbox", { name: "Complete “E2E-FU undo click”" }).click();
    const toast = page.getByTestId("toast").filter({ hasText: "E2E-FU undo click" });
    await expect(toast).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(toast).toBeHidden();
    // Past the moment the tick would have been written.
    await page.clock.runFor(2500);
    await expect(page.getByRole("checkbox", { name: "Complete “E2E-FU undo click”" })).toHaveAttribute("aria-checked", "false");
    expect((await tasksNamed(page, "E2E-FU undo click"))[0]?.completed).toBe(false);
  });

  test.describe("touch", () => {
    test.use(PHONE);
    test("tap the circle, tap Undo on the toast straight away: the task stays open", async ({ page }) => {
      await page.clock.install();
      await openPhone(page);
      const list = await createList(page, "E2E-FU Undo phone");
      await createTask(page, { list, title: "E2E-FU undo tap" });
      await page.goto(`/i/${list}`);
      await synced(page);
      await page.getByRole("checkbox", { name: "Complete “E2E-FU undo tap”" }).tap();
      const toast = page.getByTestId("toast").filter({ hasText: "E2E-FU undo tap" });
      await toast.getByRole("button", { name: "Undo" }).tap();
      await expect(toast).toBeHidden();
      await page.clock.runFor(2500);
      await expect(page.getByRole("checkbox", { name: "Complete “E2E-FU undo tap”" })).toHaveAttribute("aria-checked", "false");
      expect((await tasksNamed(page, "E2E-FU undo tap"))[0]?.completed).toBe(false);
    });
  });
});

test.describe("Escape closes the task", () => {
  test("open a task with a click, press Escape: the panel closes and the focus is back on its row", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    const list = await createList(page, "E2E-FU Esc");
    await createTask(page, { list, title: "E2E-FU esc me" });
    await page.goto(`/i/${list}`);
    await synced(page);
    await page.getByRole("button", { name: "E2E-FU esc me" }).click();
    await expect(page.getByLabel("Task title")).toHaveValue("E2E-FU esc me", { timeout: TIMEOUTS.navigation });
    await expect(page).toHaveURL(/[?&]task=/);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("task-detail")).toHaveCount(0);
    await expect(page).not.toHaveURL(/[?&]task=/);
    await expect(page.getByRole("button", { name: "E2E-FU esc me" })).toBeFocused();
    // Again, with the focus inside the panel on one of its buttons.
    await page.getByRole("button", { name: "E2E-FU esc me" }).click();
    await expect(page.getByLabel("Task title")).toBeVisible({ timeout: TIMEOUTS.navigation });
    await page.getByTestId("task-detail").getByRole("button", { name: "Add subtasks" }).focus();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("task-detail")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "E2E-FU esc me" })).toBeFocused();
  });
});

test.describe("phone sheet targets", () => {
  test.use(PHONE);
  test("the circle, the chips and Add link are boxes of 44 px or more", async ({ page }) => {
    await openPhone(page);
    const list = await createList(page, "E2E-FU Targets");
    await createTask(page, { list, title: "E2E-FU big targets" });
    await page.goto(`/i/${list}`);
    await synced(page);
    await page.getByRole("button", { name: "E2E-FU big targets" }).tap();
    const sheet = page.getByTestId("task-detail");
    await expect(page.getByLabel("Task title")).toHaveValue("E2E-FU big targets", { timeout: TIMEOUTS.navigation });
    const height = async (target: ReturnType<Page["locator"]>) => (await target.boundingBox())?.height ?? 0;
    const circle = sheet.getByRole("checkbox", { name: "Complete “E2E-FU big targets”" });
    expect(await height(circle)).toBeGreaterThanOrEqual(44);
    expect((await circle.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(44);
    // The ring drawn inside stays 22 px.
    expect(await height(circle.getByTestId("task-check-circle"))).toBeLessThan(26);
    for (const chip of await sheet.getByTestId("task-add-chips").getByRole("button").all()) expect(await height(chip)).toBeGreaterThanOrEqual(44);
    expect(await height(sheet.getByRole("button", { name: "Add link" }))).toBeGreaterThanOrEqual(44);
  });
});

test.describe("Today does not shift as it loads", () => {
  test("a reload after a cut-off first load: the \"from earlier\" row is there in the first frame, nothing moves (CLS under 0.01)", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/today", { agenda: true });
    const list = await createList(page, "E2E-FU Shift");
    await createTask(page, { list, title: "E2E-FU late one", dueDate: isoDay(-2) });
    await createTask(page, { list, title: "E2E-FU today one", dueDate: isoDay(0) });
    await page.reload();
    await expect(page.getByText("E2E-FU late one")).toBeVisible({ timeout: TIMEOUTS.navigation });
    await synced(page);
    // What a reload in the middle of the first load leaves on the device: part of the tasks, no record of a finished sync.
    await page.goto("/api/health");
    await page.evaluate(async (title) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open("drift-offline");
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const done = (tx: IDBTransaction) => new Promise<void>((resolve) => { tx.oncomplete = () => resolve(); });
      const tx = db.transaction(["syncMeta", "tasks"], "readwrite");
      tx.objectStore("syncMeta").clear();
      const tasks = tx.objectStore("tasks");
      const all = await new Promise<Array<{ id: string; title: string }>>((resolve) => { const req = tasks.getAll(); req.onsuccess = () => resolve(req.result as Array<{ id: string; title: string }>); });
      for (const task of all) if (task.title === title) tasks.delete(task.id);
      await done(tx);
      db.close();
    }, "E2E-FU late one");
    await page.addInitScript(() => {
      const w = window as unknown as { __cls: number };
      w.__cls = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) if (!entry.hadRecentInput) w.__cls += entry.value;
      }).observe({ type: "layout-shift", buffered: true });
    });
    await page.goto("/tasks/today");
    await expect(page.getByText("E2E-FU late one")).toBeVisible({ timeout: TIMEOUTS.navigation });
    await expect(page.getByText("E2E-FU today one")).toBeVisible();
    await synced(page);
    expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThan(0.01);
  });
});

test.describe("phone Today", () => {
  test.use(PHONE);
  test("with an overdue task, the first task of the day is in the top half of the screen", async ({ page }) => {
    await openPhone(page, "/tasks/today");
    const list = await createList(page, "E2E-FU Phone day");
    await createTask(page, { list, title: "E2E-FU slipped", dueDate: isoDay(-1) });
    await createTask(page, { list, title: "E2E-FU first of today", dueDate: isoDay(0) });
    await page.reload();
    const row = page.getByTestId("anytime-row").first();
    await expect(row).toBeVisible({ timeout: TIMEOUTS.navigation });
    await expect(page.locator('section[aria-label="From earlier"]')).toBeVisible();
    expect((await row.boundingBox())?.y ?? 999).toBeLessThan(844 / 2);
  });
});
