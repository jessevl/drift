/**
 * @file tasks-tick-and-today.spec.ts
 * @description End-to-end tests of Tasks as the steps a person takes: X ticks the row the keyboard is on in place (J, X, J, X, J, X completes the first three tasks; a second X on a lingering row takes it back; the keyboard moves on when the row leaves), J works after a click on blank space in the list, the phone's Today shows its schedule list in the first screen and five To do rows and a "Show N more" row, a quick add in All tasks grouped by list scrolls to the new row and lights it, the activity row names priority changes, and the Tasks toasts quote with curly quotes.
 *
 * Each test makes its own "E2E-TT ..." lists and tasks and removes them when it is done.
 */
import { devices, expect, test, type Page } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import { cleanUp, clickBlankBar, createList, createTask, isoDay, openApp, synced, tasksNamed } from "./tasks-helpers";

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: devices["Pixel 7"].userAgent };

test.afterEach(async ({ page }) => {
  if (page.url().startsWith("http")) await cleanUp(page, "E2E-TT ");
});

const row = (page: Page, title: string) => page.getByTestId("task-row").filter({ hasText: title });

/** A list of `count` tasks "E2E-TT <prefix> 1".."n", opened, with the titles in the order the rows are drawn. */
async function listOf(page: Page, prefix: string, count: number): Promise<string[]> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, "/tasks/all");
  const list = await createList(page, `E2E-TT ${prefix}`);
  for (let i = 1; i <= count; i++) await createTask(page, { list, title: `E2E-TT ${prefix} ${i}` });
  await page.goto(`/i/${list}`);
  await expect(row(page, `E2E-TT ${prefix} ${count}`)).toBeVisible({ timeout: TIMEOUTS.navigation });
  return page.getByTestId("task-row").locator("[data-task-open] > span:first-child").allInnerTexts();
}

async function completedOf(page: Page, prefix: string): Promise<string[]> {
  return (await tasksNamed(page, `E2E-TT ${prefix} `)).filter((t) => t.completed).map((t) => t.title).sort();
}

test.describe("X ticks in place", () => {
  test("J, X, J, X, J, X from nothing focused completes the first three tasks", async ({ page }) => {
    const titles = await listOf(page, "Triage", 6);
    // A click on the blank header area, then the keys at typing speed.
    await clickBlankBar(page);
    for (const key of ["j", "x", "j", "x", "j", "x"]) await page.keyboard.press(key);
    await expect.poll(() => completedOf(page, "Triage"), { timeout: 15_000 }).toEqual(titles.slice(0, 3).sort());
    // The ticked rows have left; the keyboard is on the row that took the last one's place.
    await expect(row(page, titles[3] ?? "")).toHaveAttribute("data-key-focus", "true");
    await expect(row(page, titles[3] ?? "").locator("[data-task-open]")).toBeFocused();
  });

  test("X keeps the focus on the ticked row while it lingers; a second X takes it back; J moves on from it", async ({ page }) => {
    const titles = await listOf(page, "Linger", 4);
    await clickBlankBar(page);
    await page.keyboard.press("j");
    await page.keyboard.press("x");
    // The row stays, struck, with the keyboard on it.
    await expect(row(page, titles[0] ?? "")).toHaveAttribute("data-key-focus", "true");
    await expect(row(page, titles[0] ?? "").locator("[data-task-open] span").first()).toHaveClass(/line-through/);
    await page.keyboard.press("x");
    await expect(row(page, titles[0] ?? "").locator("[data-task-open] span").first()).not.toHaveClass(/line-through/);
    // Long after the row would have left, it is still there and open.
    await page.waitForTimeout(2000);
    await expect(row(page, titles[0] ?? "")).toBeVisible();
    expect(await completedOf(page, "Linger")).toEqual([]);
    // Tick it again and step on while it lingers: J goes to the next row.
    await page.keyboard.press("x");
    await page.keyboard.press("j");
    await expect(row(page, titles[1] ?? "")).toHaveAttribute("data-key-focus", "true");
    await expect.poll(() => completedOf(page, "Linger"), { timeout: 15_000 }).toEqual([titles[0]]);
    await expect(row(page, titles[1] ?? "").locator("[data-task-open]")).toBeFocused();
  });

  test("Shift+J selects a range and X completes all of it at once", async ({ page }) => {
    const titles = await listOf(page, "Range", 4);
    await clickBlankBar(page);
    await page.keyboard.press("j");
    await page.keyboard.press("Shift+j");
    await page.keyboard.press("Shift+j");
    await page.keyboard.press("x");
    await expect.poll(() => completedOf(page, "Range"), { timeout: 15_000 }).toEqual(titles.slice(0, 3).sort());
    await expect(page.getByText("3 tasks completed")).toBeVisible();
  });
});

test.describe("J after a click on blank space", () => {
  test("a click in the margin left of the rows leaves the focus on the page; J then focuses the first row", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    const list = await createList(page, "E2E-TT Margin");
    await createTask(page, { list, title: "E2E-TT margin a" });
    await page.goto("/tasks/all");
    await expect(row(page, "E2E-TT margin a")).toBeVisible({ timeout: TIMEOUTS.navigation });
    const first = page.getByTestId("task-row").first();
    const box = await first.boundingBox();
    // Blank space in the stage, left of the rows (x≈305 at this size), at the height of the first row.
    await page.mouse.click(Math.max(5, (box?.x ?? 330) - 25), (box?.y ?? 400) + 10);
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("MAIN");
    await page.keyboard.press("j");
    await expect(first).toHaveAttribute("data-key-focus", "true");
    await expect(first.locator("[data-task-open]")).toBeFocused();
    await page.keyboard.press("j");
    await expect(page.getByTestId("task-row").nth(1)).toHaveAttribute("data-key-focus", "true");
    // Again from blank space: J goes on from the row it was on.
    await page.mouse.click(Math.max(5, (box?.x ?? 330) - 25), (box?.y ?? 400) + 10);
    await page.keyboard.press("j");
    await expect(page.getByTestId("task-row").nth(2)).toHaveAttribute("data-key-focus", "true");
  });
});

test.describe("phone Today folds a long To do list", () => {
  test.use(PHONE);
  test("five To do rows, then a 44 px Show N more row that opens the rest in place; the choice holds for the day; the schedule is in the first screen", async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto("/tasks/today");
    await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
    await page.evaluate(() => localStorage.removeItem("drift-anytime-open"));
    const list = await createList(page, "E2E-TT Long day");
    for (let i = 1; i <= 30; i++) await createTask(page, { list, title: `E2E-TT anytime ${String(i).padStart(2, "0")}`, dueDate: isoDay(0) });
    await createTask(page, { list, title: "E2E-TT at two", dueDate: isoDay(0), dueTime: 14 * 60, durationMinutes: 60 });
    await page.reload();
    await synced(page);
    const rows = page.getByTestId("anytime-row");
    const more = page.getByRole("button", { name: /^Show \d+ more$/ });
    await expect(more).toBeVisible({ timeout: TIMEOUTS.navigation });
    await expect(rows).toHaveCount(5);
    // The count follows the tasks as they arrive: wait for the 30 made here (25 or more behind the row).
    const hiddenNow = async () => Number(/\d+/.exec((await more.textContent()) ?? "")?.[0] ?? 0);
    await expect.poll(hiddenNow, { timeout: TIMEOUTS.navigation }).toBeGreaterThanOrEqual(25);
    const hidden = await hiddenNow();
    expect((await more.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    // The schedule is not pushed down by the long list: on a phone it is a short list above it, in the first screen.
    const schedule = page.getByRole("region", { name: "Schedule" });
    await expect(schedule).toBeVisible();
    // After 15:00 the task is over and folds into "1 earlier".
    await expect(schedule.getByTestId("schedule-row").filter({ hasText: "E2E-TT at two" }).or(schedule.getByRole("button", { name: /^\d+ earlier$/ }))).toBeVisible();
    const top = await schedule.evaluate((el) => el.getBoundingClientRect().top);
    expect(top).toBeLessThan(844);
    expect(top).toBeLessThan((await more.boundingBox())?.y ?? 0);
    // Open: every row in place, and the row is gone.
    await more.tap();
    await expect(rows).toHaveCount(5 + hidden);
    await expect(more).toHaveCount(0);
    // Held for today: a reload keeps them open; a choice made on another day does not count.
    await page.reload();
    await synced(page);
    await expect(rows).toHaveCount(5 + hidden, { timeout: TIMEOUTS.navigation });
    await page.evaluate((day) => localStorage.setItem("drift-anytime-open", day), isoDay(-1));
    await page.reload();
    await synced(page);
    await expect(page.getByRole("button", { name: /^Show \d+ more$/ })).toBeVisible({ timeout: TIMEOUTS.navigation });
  });

  test("the desktop shows every To do row", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/today", { agenda: true });
    const list = await createList(page, "E2E-TT Desk day");
    for (let i = 1; i <= 8; i++) await createTask(page, { list, title: `E2E-TT desk ${i}`, dueDate: isoDay(0) });
    await page.reload();
    await expect(page.getByTestId("anytime-row").filter({ hasText: "E2E-TT desk 8" })).toBeVisible({ timeout: TIMEOUTS.navigation });
    await expect(page.getByRole("button", { name: /^Show \d+ more$/ })).toHaveCount(0);
  });
});

test.describe("quick add shows the new row", () => {
  test("in All tasks grouped by list, Enter scrolls to the new row in its group and lights it", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    const list = await createList(page, "E2E-TT Aaa long");
    for (let i = 1; i <= 25; i++) await createTask(page, { list, title: `E2E-TT filler ${i}` });
    await page.goto("/tasks/all");
    await expect(row(page, "E2E-TT filler 25")).toBeAttached({ timeout: TIMEOUTS.navigation });
    await synced(page);
    const add = page.getByRole("combobox", { name: "Add a task" });
    await add.click();
    await add.pressSequentially("E2E-TT Fresh one");
    await page.keyboard.press("Enter");
    const fresh = row(page, "E2E-TT Fresh one");
    await expect(fresh).toBeInViewport({ timeout: 5_000 });
    // The same coral wash as the toast's Show.
    expect(await fresh.evaluate((el) => el.getAnimations().length)).toBeGreaterThan(0);
  });

  for (const path of ["/tasks/today", "/tasks/upcoming"]) {
    test(`a quick add in ${path} that lands in the view is in view`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openApp(page, path);
      const add = page.getByRole("combobox", { name: "Add a task" });
      await add.click();
      // Upcoming shows dated tasks: give it one.
      await add.pressSequentially(path.endsWith("upcoming") ? "E2E-TT Soon one in 3 days" : "E2E-TT Now one");
      await page.keyboard.press("Enter");
      await expect(row(page, path.endsWith("upcoming") ? "E2E-TT Soon one" : "E2E-TT Now one").or(page.getByTestId("anytime-row").filter({ hasText: "E2E-TT Now one" })).first()).toBeInViewport({ timeout: 5_000 });
    });
  }
});

test.describe("phone + to the new-task sheet", () => {
  test.use(PHONE);
  test("tap + in Tasks: the sheet and its field are there well within 300 ms (no Suspense reveal wait)", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto("/tasks/today");
    await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
    await synced(page);
    const plus = page.getByRole("button", { name: "New task", exact: true }).first();
    const times: number[] = [];
    for (let i = 0; i < 3; i++) {
      // The first + soon after the page opened (the sheet's lazy chunk is fetched at the first idle moment).
      await page.reload();
      await synced(page);
      await page.evaluate(() => {
        const w = window as unknown as { __down: number; __ready: Promise<number> };
        w.__down = 0;
        addEventListener("pointerdown", () => (w.__down = performance.now()), { capture: true, once: true });
        w.__ready = new Promise<number>((resolve) => {
          const tick = () => (w.__down && document.querySelector('[role=dialog] input, [role=dialog] textarea') ? requestAnimationFrame(() => resolve(performance.now() - w.__down)) : requestAnimationFrame(tick));
          tick();
        });
      });
      await plus.tap();
      times.push(await page.evaluate(() => (window as unknown as { __ready: Promise<number> }).__ready));
    }
    times.sort((a, b) => a - b);
    expect(times[1], `tap to field: ${times.map(Math.round).join(", ")} ms`).toBeLessThan(250);
  });
});
