/**
 * @file tasks-agenda.spec.ts
 * @description End-to-end tests of Today as an agenda against the real backend: timed tasks on the schedule rail (its empty hours folded) and the rest under To do, only Filter in the docked bar, giving a task a time by dragging it onto the timeline (which opens to the whole day while a task from the list is over it; a dashed slot, snapped to 15 minutes), changing its length from the bottom edge, dropping the time again, the "from earlier" row, quick add reading a time and a length, and a task time kept after a reload.
 *
 * Each test makes its own "E2E-A ..." lists and tasks through the record API and removes them when it is done.
 */
import { dragHover, dragTo } from "./drag-helpers";
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import {
  cleanUp,
  createList,
  createTask,
  isoDay,
  openApp,
  synced,
  fullDayY,
  tasksNamed,
  timelineY,
} from "./tasks-helpers";

test.describe.configure({ mode: "serial" });

// Today scrolls its now line into view, and at night that scrolls the Anytime list out from under a drag. The clock is pinned to
// 10:00 on the machine's date (only Date is fixed, timers still run), so the timeline looks the same at any hour.
test.beforeEach(async ({ page }) => {
  const morning = new Date();
  morning.setHours(10, 0, 0, 0);
  await page.clock.setFixedTime(morning);
});

// A taller window keeps the later hours of the timeline on screen for the drags.
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 960 });
});

test.afterEach(async ({ page }) => {
  await cleanUp(page, "E2E-A ");
});

/** Waits until the Anytime list has stopped changing: the starter tasks arrive after a reload and move the rows, and a drag that starts on a row that then shifts grabs the wrong task (and leaves a time on a starter task that the snapshots then show). */
async function anytimeSettled(page: Page) {
  let last = -1;
  await expect
    .poll(
      async () => {
        const count = await page.getByTestId("anytime-row").count();
        const same = count === last;
        last = count;
        return same && count > 0;
      },
      { intervals: [500], timeout: 15_000 },
    )
    .toBe(true);
}

async function timeOf(page: Page, title: string) {
  const [task] = await page.request
    .get("/api/collections/tasks/records", {
      headers: {
        Authorization: await page.evaluate(
          () =>
            (JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as { token?: string }).token ?? "",
        ),
      },
      params: { filter: `title = '${title}'`, fields: "dueDate,dueTime,durationMinutes" },
    })
    .then((r) => r.json() as Promise<{ items: Array<{ dueDate: string; dueTime: number | null; durationMinutes: number }> }>)
    .then((j) => j.items);
  return task;
}

test("Today is an agenda: timed tasks on the schedule rail with the empty hour folded, the rest under To do, a ring for the day", async ({
  page,
}) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-A Agenda list");
  await createTask(page, { list, title: "E2E-A Call plumber", dueDate: isoDay(0), dueTime: 600, durationMinutes: 30 });
  await createTask(page, { list, title: "E2E-A Site walk", dueDate: isoDay(0), dueTime: 720, durationMinutes: 60 });
  await createTask(page, { list, title: "E2E-A Morning walk", dueDate: isoDay(0) });
  await page.reload();
  await synced(page);

  const grid = page.getByTestId("agenda-grid");
  await expect(grid.getByTestId("agenda-block").filter({ hasText: "E2E-A Call plumber" })).toHaveAttribute("data-start", "600", { timeout: TIMEOUTS.login });
  const walk = grid.getByTestId("agenda-block").filter({ hasText: "E2E-A Site walk" });
  await expect(walk).toHaveAttribute("data-duration", "60");
  await expect(walk).toContainText("12:00 to 13:00");
  // The rail starts at the first task's hour, so the 10:00 block sits at its top; the empty 11:00 hour between the two is one short band.
  const box = await grid.boundingBox();
  const block = await grid.getByTestId("agenda-block").filter({ hasText: "E2E-A Call plumber" }).boundingBox();
  expect(Math.round((block?.y ?? 0) - (box?.y ?? 0))).toBe(Math.round(await timelineY(page, 600)));
  expect(Math.round(await timelineY(page, 600))).toBe(0);
  await expect(grid.getByTestId("agenda-fold")).toHaveText("11:00 to 12:00 free");
  const fold = await grid.getByTestId("agenda-fold").boundingBox();
  expect(Math.round((fold?.height ?? 0) + 4)).toBe(28);

  await expect(page.getByRole("list", { name: "To do" }).getByText("E2E-A Morning walk")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
  await expect(page.getByTestId("agenda-subline")).toContainText(/\d+ to go|All done/);
  // Today is this one view: no display switch, and only Filter (no Group or Sort), in the docked bar.
  const bar = page.locator("[data-docked-bar]");
  await expect(bar.getByRole("button", { name: "List", exact: true })).toHaveCount(0);
  await expect(bar.getByRole("button", { name: "Board", exact: true })).toHaveCount(0);
  const tools = bar.getByRole("group", { name: "Arrange" });
  await expect(tools.getByRole("button")).toHaveCount(1);
  await expect(tools.getByRole("button", { name: /^Filter/ })).toBeVisible();
  await expect(bar.getByRole("button", { name: /^(Group|Sort):/ })).toHaveCount(0);
  // The To do row says what the page does not: its list, and not the day (it is today).
  const walkRow = page.getByRole("list", { name: "To do" }).getByTestId("anytime-row").filter({ hasText: "E2E-A Morning walk" });
  await expect(walkRow).toContainText("E2E-A Agenda list");
  await expect(walkRow.getByTestId("due-badge")).toHaveCount(0);
});

test("dragging an Anytime task onto the timeline shows a dashed slot and gives it a time, snapped to 15 minutes", async ({
  page,
}) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-A Drag list");
  await createTask(page, { list, title: "E2E-A Send photos", dueDate: isoDay(0) });
  await page.reload();
  await synced(page);

  const row = page.getByTestId("anytime-row").filter({ hasText: "E2E-A Send photos" });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
  await anytimeSettled(page);
  const grid = page.getByTestId("agenda-grid");
  // While a task from the list is dragged the rail shows 08:00 to 18:00; 5 px past 11:00 is still 11:00 after snapping, 11 px more reaches 11:15.
  await dragTo(page, row, grid, { targetPosition: { x: 200, y: fullDayY(11 * 60) + 5 } });
  await expect.poll(async () => (await timeOf(page, "E2E-A Send photos"))?.dueTime, { timeout: 10_000 }).toBe(660);
  expect((await timeOf(page, "E2E-A Send photos"))?.dueDate).toBe(isoDay(0));
  await expect(grid.getByTestId("agenda-block").filter({ hasText: "E2E-A Send photos" })).toHaveAttribute("data-start", "660");
  await expect(page.getByTestId("anytime-row").filter({ hasText: "E2E-A Send photos" })).toHaveCount(0);

  // A quarter hour later. A block moved on the rail keeps the rail as it is drawn (the task's own hour), so it does not shift under the pointer.
  const block = grid.getByTestId("agenda-block").filter({ hasText: "E2E-A Send photos" });
  await dragTo(page, block, grid, { sourcePosition: { x: 80, y: 6 }, targetPosition: { x: 200, y: (await timelineY(page, 11 * 60)) + 16 + 6 } });
  await expect.poll(async () => (await timeOf(page, "E2E-A Send photos"))?.dueTime, { timeout: 10_000 }).toBe(11 * 60 + 15);
});

test("a task dragged in from the list opens the rail to the whole day, and the dashed slot follows the pointer", async ({
  page,
}) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-A Slot list");
  await createTask(page, { list, title: "E2E-A Slot task", dueDate: isoDay(0) });
  await createTask(page, { list, title: "E2E-A Slot anchor", dueDate: isoDay(0), dueTime: 16 * 60, durationMinutes: 30 });
  await page.reload();
  await synced(page);
  const row = page.getByTestId("anytime-row").filter({ hasText: "E2E-A Slot task" });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
  await anytimeSettled(page);
  const grid = page.getByTestId("agenda-grid");
  // At rest the rail holds only the 16:00 task's hour.
  await expect(grid.getByTestId("agenda-block").filter({ hasText: "E2E-A Slot anchor" })).toBeVisible();
  expect(Math.round(await timelineY(page, 16 * 60))).toBe(0);
  const gridBox = await grid.boundingBox();
  if (!gridBox) throw new Error("layout missing");

  await dragHover(page, row, grid, { sourcePosition: { x: 60, y: 10 }, targetPosition: { x: 200, y: fullDayY(9 * 60) + 20 } });
  const slot = page.getByTestId("agenda-slot");
  await expect(slot).toBeVisible();
  // The whole working day, with no hour folded away, while the task is over it.
  await expect(grid.getByTestId("agenda-fold")).toHaveCount(0);
  await expect(slot).toContainText("09:15 to 09:45");
  await expect(slot).toContainText("drop to schedule");
  await page.mouse.move(gridBox.x + 200, gridBox.y + fullDayY(14 * 60) + 2, { steps: 4 });
  await expect(slot).toHaveAttribute("data-start", String(14 * 60));
  await page.mouse.up();
  await expect.poll(async () => (await timeOf(page, "E2E-A Slot task"))?.dueTime, { timeout: 10_000 }).toBe(14 * 60);
  // After the drop the rail is compact again: the empty 15:00 hour between the two tasks is a band.
  await expect(grid.getByTestId("agenda-fold")).toHaveText("15:00 to 16:00 free");
});

test("dragging the bottom edge of a block changes its length in 15-minute steps", async ({
  page,
}) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-A Resize list");
  await createTask(page, { list, title: "E2E-A Resize me", dueDate: isoDay(0), dueTime: 600, durationMinutes: 30 });
  await page.reload();
  await synced(page);
  const block = page.getByTestId("agenda-block").filter({ hasText: "E2E-A Resize me" });
  await expect(block).toBeVisible({ timeout: TIMEOUTS.login });
  await block.hover();
  const handle = block.getByTestId("agenda-resize");
  const box = await handle.boundingBox();
  if (!box) throw new Error("no handle");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 1);
  await page.mouse.down();
  // 32 px is 30 minutes: 30 to 60.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 1 + 32, { steps: 6 });
  await expect(block).toHaveAttribute("data-duration", "60");
  await page.mouse.up();
  await expect.poll(async () => (await timeOf(page, "E2E-A Resize me"))?.durationMinutes, { timeout: 10_000 }).toBe(60);
  expect((await timeOf(page, "E2E-A Resize me"))?.dueTime).toBe(600);

  // The keyboard does the same in 15-minute steps.
  await handle.focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await timeOf(page, "E2E-A Resize me"))?.durationMinutes, { timeout: 10_000 }).toBe(75);
});

test("dropping a timed task off the timeline keeps its day and drops its time", async ({
  page,
}) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-A Off list");
  await createTask(page, { list, title: "E2E-A Off task", dueDate: isoDay(0), dueTime: 540, durationMinutes: 30 });
  await page.reload();
  await synced(page);
  const block = page.getByTestId("agenda-block").filter({ hasText: "E2E-A Off task" });
  await expect(block).toBeVisible({ timeout: TIMEOUTS.login });
  await dragTo(page, block, page.getByTestId("anytime-drop"));
  await expect(page.getByTestId("anytime-row").filter({ hasText: "E2E-A Off task" })).toBeVisible({ timeout: TIMEOUTS.login });
  await expect.poll(async () => (await timeOf(page, "E2E-A Off task"))?.dueTime ?? null, { timeout: 10_000 }).toBeNull();
  expect((await timeOf(page, "E2E-A Off task"))?.dueDate).toBe(isoDay(0));
});

test("the \"from earlier\" row moves every overdue task to today", async ({ page }) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-A Late list");
  await createTask(page, { list, title: "E2E-A Late one", dueDate: isoDay(-2) });
  await createTask(page, { list, title: "E2E-A Late two", dueDate: isoDay(-3) });
  await page.reload();
  await synced(page);
  const banner = page.getByRole("region", { name: "From earlier" });
  await expect(banner).toContainText(/\d+ from earlier/, { timeout: TIMEOUTS.login });
  // The row names the oldest task: once it is "Late two" (due three days ago) both tasks have arrived, and "Move all" moves what the row holds when clicked.
  await expect(banner).toContainText("E2E-A Late two");
  await banner.getByRole("button", { name: "Move all to today" }).click();
  await expect.poll(async () => (await tasksNamed(page, "E2E-A Late")).map((t) => t.dueDate), { timeout: 10_000 }).toEqual([isoDay(0), isoDay(0)]);
  await expect(page.getByTestId("anytime-row").filter({ hasText: "E2E-A Late one" })).toBeVisible();
});

test("quick add reads a time and a length into chips and makes a timed task", async ({
  page,
}) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const field = page.getByRole("main").getByRole("combobox", { name: "Add a task" });
  await field.fill("E2E-A Stand-up 9:30 for 15m ");
  await expect(page.getByTestId("quick-chip").filter({ hasText: "09:30" })).toBeVisible();
  await expect(page.getByTestId("quick-chip").filter({ hasText: "15m" })).toBeVisible();
  await field.press("Enter");
  const block = page.getByTestId("agenda-block").filter({ hasText: "E2E-A Stand-up" });
  await expect(block).toHaveAttribute("data-start", String(9 * 60 + 30), { timeout: TIMEOUTS.login });
  await expect(block).toHaveAttribute("data-duration", "15");
  await synced(page);
  await expect.poll(async () => timeOf(page, "E2E-A Stand-up"), { timeout: 10_000 }).toMatchObject({ dueDate: isoDay(0), dueTime: 570, durationMinutes: 15 });
});

test("ticking an Anytime task strikes it, folds it away and moves the progress", async ({
  page,
}) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-A Tick list");
  await createTask(page, { list, title: "E2E-A Tick task", dueDate: isoDay(0) });
  await page.reload();
  await synced(page);
  const row = page.getByTestId("anytime-row").filter({ hasText: "E2E-A Tick task" });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
  const progress = page.getByTestId("agenda-subline");
  const before = await progress.textContent();
  await row.getByRole("checkbox").click();
  await expect(row).toHaveCount(0, { timeout: 8000 });
  await expect(progress).not.toHaveText(before ?? "");
});

test("the side panel is one scroll and its Time row puts a task on the timeline", async ({
  page,
}) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-A Panel list");
  await createTask(page, {
    list,
    title: "E2E-A Panel task",
    dueDate: isoDay(0),
    subtasks: [
      { id: "s1", title: "First step", completed: true },
      { id: "s2", title: "Second step", completed: false },
    ],
  });
  await page.reload();
  await synced(page);
  const row = page.getByTestId("anytime-row").filter({ hasText: "E2E-A Panel task" });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
  await row.getByRole("button", { name: /E2E-A Panel task/ }).click();

  const panel = page.getByTestId("side-panel");
  await expect(panel.getByRole("textbox", { name: "Task title" })).toHaveValue("E2E-A Panel task");
  // Details, then subtasks with their ring, then activity: one scroll and no tabs.
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(panel.getByText("1 of 2")).toBeVisible();
  await expect(panel.getByTestId("task-activity")).toBeVisible();

  // Every empty property is a dashed "Add ..." chip; once set, it turns into a pill.
  await panel.getByRole("button", { name: "Add time", exact: true }).click();
  await page.getByLabel("Time", { exact: true }).fill("14:30");
  // A whole time closes the picker; an Escape now would close the task itself, so the next chip is just clicked.
  await panel.getByRole("button", { name: "Add duration", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "1h", exact: true }).click();
  const block = page.getByTestId("agenda-block").filter({ hasText: "E2E-A Panel task" });
  await expect(block).toHaveAttribute("data-start", String(14 * 60 + 30), { timeout: TIMEOUTS.login });
  await expect(block).toHaveAttribute("data-duration", "60");
  await synced(page);
  // The time and the length are two writes: "Synced" can show between them, so poll for the server to hold both.
  await expect.poll(() => timeOf(page, "E2E-A Panel task"), { timeout: 10_000 }).toMatchObject({ dueTime: 870, durationMinutes: 60 });
  // The day and the time are one pill, the length another.
  await expect(panel.getByRole("button", { name: /^Due/ })).toContainText("Today 14:30");
  await expect(panel.getByRole("button", { name: /^Duration/ })).toContainText("1h");
});
