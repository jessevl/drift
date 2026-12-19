/**
 * @file tasks-phone-and-activity.spec.ts
 * @description End-to-end tests of Tasks as the steps a person takes: a reload on the phone never leaves an empty task sheet, the phone's Today shows the next timed task in its schedule list and folds the "from earlier" row to one line, the phone's Today and Upcoming targets are 44 px, a tick by Sam leaves the row the way a local tick does (struck, a "Sam" mark, then it fades), the line "Sam completed N today" is a 44 px control, the task's activity row follows a priority change live, the move toast names the task and the list, ticks far apart get a toast each and Ctrl+Z undoes only the latest, a tick taken back takes its toast with it, and the filter menu stays open for a second pick.
 *
 * Each test makes its own "E2E-PAC ..." lists and tasks and removes them when it is done.
 */
import { devices, expect, test, type Page } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import { cleanUp, clickBlankBar, createList, createTask, inboxId, isoDay, openApp, synced, tasksNamed } from "./tasks-helpers";
import { demoAndSam } from "./two-people";

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: devices["Pixel 7"].userAgent };

test.afterEach(async ({ page }) => {
  if (page.url().startsWith("http")) await cleanUp(page, "E2E-PAC ");
});

const row = (page: Page, title: string) => page.getByTestId("task-row").filter({ hasText: title });
const toast = (page: Page, text: string | RegExp) => page.getByTestId("toast").filter({ hasText: text });

/** The phone has no sidebar for openApp to wait on: open a Tasks route and wait for the session and the sync. */
async function openPhone(page: Page, path = "/tasks/inbox"): Promise<void> {
  await page.goto(path);
  await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
  await synced(page);
}

/** Steps the keyboard through the rows until `title` has it. */
async function jTo(page: Page, title: string): Promise<void> {
  const mine = page.locator('[data-key-focus="true"]').filter({ hasText: title });
  // Down first, then up: after a move the keyboard may sit below the row.
  for (const key of ["j", "k"]) {
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press(key);
      if ((await mine.count()) > 0) return;
    }
  }
  throw new Error(`J and K never reached ${title}`);
}

test.describe("phone reload with a task open", () => {
  test.use(PHONE);
  test("tap a task, then open the list again without ?task: no sheet; a link with ?task opens that task's sheet", async ({ page }) => {
    await openPhone(page, "/tasks/inbox");
    const inbox = await inboxId(page);
    const id = await createTask(page, { list: inbox, title: "E2E-PAC sheet task" });
    await page.goto("/tasks/inbox");
    await synced(page);
    await row(page, "E2E-PAC sheet task").locator("[data-task-open] > span").first().tap();
    await expect(page.getByLabel("Task title")).toHaveValue("E2E-PAC sheet task", { timeout: TIMEOUTS.navigation });
    expect(page.url()).toContain(`task=${id}`);
    // The list's address again, a full load.
    await page.goto("/tasks/inbox");
    await synced(page);
    await expect(row(page, "E2E-PAC sheet task")).toBeVisible({ timeout: TIMEOUTS.navigation });
    await expect(page.getByTestId("task-details-empty")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // And a plain reload of that address.
    await page.reload();
    await synced(page);
    await expect(row(page, "E2E-PAC sheet task")).toBeVisible({ timeout: TIMEOUTS.navigation });
    await expect(page.getByTestId("task-details-empty")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // A link that names the task opens its sheet.
    await page.goto(`/tasks/inbox?task=${id}`);
    await expect(page.getByLabel("Task title")).toHaveValue("E2E-PAC sheet task", { timeout: TIMEOUTS.navigation });
  });
});

test.describe("phone Today: the next timed task in the first screen", () => {
  test.use(PHONE);
  test("17 to do and 14 overdue: the schedule list shows the next timed task above y 600; the \"from earlier\" row is one 44 px row that opens", async ({ page }) => {
    test.setTimeout(120_000);
    const now = new Date();
    const later = Math.ceil((now.getHours() * 60 + now.getMinutes() + 30) / 15) * 15;
    test.skip(later > 23 * 60 + 30, "no time left in the day for a task later today");
    await openPhone(page, "/tasks/today");
    await page.evaluate(() => localStorage.removeItem("drift-anytime-open"));
    const list = await createList(page, "E2E-PAC Busy day");
    for (let i = 1; i <= 17; i++) await createTask(page, { list, title: `E2E-PAC anytime ${String(i).padStart(2, "0")}`, dueDate: isoDay(0) });
    for (let i = 1; i <= 14; i++) await createTask(page, { list, title: `E2E-PAC late ${String(i).padStart(2, "0")}`, dueDate: isoDay(-2) });
    await createTask(page, { list, title: "E2E-PAC dentist", dueDate: isoDay(0), dueTime: later, durationMinutes: 30 });
    await page.reload();
    await synced(page);
    const next = page.getByRole("region", { name: "Schedule" }).getByTestId("schedule-row").filter({ hasText: "E2E-PAC dentist" });
    await expect(next).toBeVisible({ timeout: TIMEOUTS.navigation });
    const box = await next.boundingBox();
    expect(box?.y ?? 999).toBeLessThan(600);
    // Clear of the tab bar.
    expect((box?.y ?? 999) + (box?.height ?? 0)).toBeLessThan(844 - 90);
    // The phone draws no hour grid: the schedule is the list.
    await expect(page.getByTestId("agenda-grid")).toHaveCount(0);
    // The "from earlier" row: one row, the count and Move all to today, both 44 px; the tasks behind its chevron.
    const strip = page.getByRole("region", { name: "From earlier" });
    await expect(strip).toContainText(/\d+ from earlier/);
    const stripBox = await strip.boundingBox();
    expect(stripBox?.height ?? 0).toBeLessThanOrEqual(48);
    expect((await strip.getByRole("button", { name: "Move all to today" }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await expect(strip.getByRole("button", { name: "Move all to another day" })).toHaveCount(0);
    await strip.getByRole("button", { name: "Show the tasks from earlier" }).tap();
    await expect(strip.getByRole("button", { name: "Move all to another day" })).toBeVisible();
    await expect(strip.getByRole("list", { name: "Tasks from earlier" }).getByTestId("anytime-row").filter({ hasText: "E2E-PAC late" })).toHaveCount(14);
  });

  test("the desktop names the first task from earlier in its row and keeps the hour rail, not the phone's schedule list", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/today", { agenda: true });
    const list = await createList(page, "E2E-PAC Desk");
    await createTask(page, { list, title: "E2E-PAC desk late", dueDate: isoDay(-2) });
    await page.reload();
    const strip = page.getByRole("region", { name: "From earlier" });
    await expect(strip.getByTestId("overdue-was")).toContainText("E2E-PAC desk late", { timeout: TIMEOUTS.navigation });
    await expect(page.getByTestId("agenda-grid")).toBeVisible();
    await expect(page.getByTestId("schedule-row")).toHaveCount(0);
  });
});

test.describe("phone targets on Today and Upcoming", () => {
  test.use(PHONE);
  test("Move all to today, Move all to another day, a schedule row and Reschedule slipped are 44 px in their small side", async ({ page }) => {
    test.setTimeout(90_000);
    await openPhone(page, "/tasks/today");
    const list = await createList(page, "E2E-PAC Targets");
    await createTask(page, { list, title: "E2E-PAC slipped", dueDate: isoDay(-1) });
    await createTask(page, { list, title: "E2E-PAC done", dueDate: isoDay(0), completed: true, completedAt: new Date().toISOString() });
    await createTask(page, { list, title: "E2E-PAC timed", dueDate: isoDay(0), dueTime: 9 * 60, durationMinutes: 60 });
    await page.reload();
    await synced(page);
    const small = async (name: string, locator: ReturnType<Page["locator"]>) => {
      await expect(locator, name).toBeVisible({ timeout: TIMEOUTS.navigation });
      const box = await locator.boundingBox();
      expect(Math.min(box?.width ?? 0, box?.height ?? 0), name).toBeGreaterThanOrEqual(44);
    };
    const strip = page.getByRole("region", { name: "From earlier" });
    await small("Move all to today", strip.getByRole("button", { name: "Move all to today" }));
    await small("Show the tasks from earlier", strip.getByRole("button", { name: "Show the tasks from earlier" }));
    await strip.getByRole("button", { name: "Show the tasks from earlier" }).tap();
    await small("Move all to another day", strip.getByRole("button", { name: "Move all to another day" }));
    // The phone sets a time in the task's sheet (no hour grid, so no length handle); its schedule rows are 44 px tall.
    const earlier = page.getByRole("region", { name: "Schedule" }).getByRole("button", { name: /^\d+ earlier$/ });
    // After 10:00 the 09:00 task is over and folds into "1 earlier".
    if (await earlier.isVisible()) await earlier.tap();
    const timed = page.getByTestId("schedule-row").filter({ hasText: "E2E-PAC timed" });
    await expect(timed).toBeVisible({ timeout: TIMEOUTS.navigation });
    expect((await timed.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await page.goto("/tasks/upcoming");
    await synced(page);
    // "Slipped" needs a day of this week that has passed: on a Monday there is none.
    if (new Date().getDay() !== 1) await small("Reschedule slipped", page.getByTestId("reschedule-slipped"));
  });
});

test.describe("a tick by Sam", () => {
  test("the row stays struck with a Sam mark, then leaves; 'Sam completed N today' is a 44 px control that opens what Sam did", async ({ browser }) => {
    test.setTimeout(90_000);
    const people = await demoAndSam(browser);
    try {
      const page = people.demo;
      const list = await createList(page, "E2E-PAC Groceries");
      const milk = await createTask(page, { list, title: "E2E-PAC milk" });
      const eggs = await createTask(page, { list, title: "E2E-PAC eggs" });
      await createTask(page, { list, title: "E2E-PAC bread" });
      await page.goto(`/i/${list}`);
      await expect(row(page, "E2E-PAC bread")).toBeVisible({ timeout: TIMEOUTS.login });
      await synced(page);
      // A first tick by Sam shows the live connection is up (a change made before it would reach the list only on the next load).
      await people.complete(eggs);
      await expect(row(page, "E2E-PAC eggs")).toHaveCount(0, { timeout: TIMEOUTS.navigation });
      await people.complete(milk);
      const leaving = row(page, "E2E-PAC milk");
      await expect(leaving.getByTestId("remote-done")).toHaveText(/Sam/, { timeout: TIMEOUTS.navigation });
      await expect(leaving.locator("[data-task-open] span").first()).toHaveClass(/line-through/);
      await expect(leaving).toHaveCount(0, { timeout: 5_000 });
      const line = page.getByTestId("list-activity-line");
      await expect(line).toHaveText(/Sam completed 2 today/, { timeout: TIMEOUTS.navigation });
      expect((await line.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await line.tap();
      const sheet = page.getByRole("dialog");
      await expect(sheet).toContainText("E2E-PAC milk", { timeout: TIMEOUTS.navigation });
    } finally {
      await people.stop();
    }
  });
});

test.describe("the activity row follows a priority change", () => {
  test("High, then Medium, then Low: the row says low without a reload", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/inbox");
    await createTask(page, { list: await inboxId(page), title: "E2E-PAC order stamps" });
    await page.goto("/tasks/inbox");
    await row(page, "E2E-PAC order stamps").locator("[data-task-open] > span").first().click();
    const activity = page.getByTestId("task-activity");
    await expect(activity).toContainText("added", { timeout: TIMEOUTS.navigation });
    for (const level of ["High", "Medium", "Low"]) {
      await page.getByTestId("task-detail").getByRole("button", { name: /^(Add priority|Priority\b)/ }).first().click();
      await page.locator("[role=menuitem],[role=option],[role=menuitemradio]", { hasText: level }).first().click();
      await expect(activity.getByRole("listitem").first()).toContainText(new RegExp(`priority (of “[^”]+” )?to ${level.toLowerCase()}`), { timeout: 4_000 });
    }
  });
});

test.describe("the move toast says what and where", () => {
  test("M on one task, then on three: Moved “title” to List, Moved 3 tasks to List", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/inbox");
    await createList(page, "E2E-PAC Household");
    const inbox = await inboxId(page);
    for (const title of ["E2E-PAC pay rent", "E2E-PAC a", "E2E-PAC b", "E2E-PAC c"]) await createTask(page, { list: inbox, title });
    await page.goto("/tasks/inbox");
    await expect(row(page, "E2E-PAC pay rent")).toBeVisible({ timeout: TIMEOUTS.login });
    await jTo(page, "E2E-PAC pay rent");
    await page.keyboard.press("m");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.type("PAC House");
    await page.keyboard.press("Enter");
    await expect(toast(page, "Moved “E2E-PAC pay rent” to E2E-PAC Household")).toBeVisible();
    await expect(toast(page, "Moved the task")).toHaveCount(0);
    await expect(toast(page, "Moved 1 task")).toHaveCount(0);
    // The three rows sit together in the Inbox, in whatever order it sorts them: start at the first of them.
    const order = (await page.getByTestId("task-row").locator("[data-task-open] > span:first-child").allInnerTexts()).filter((t) => /^E2E-PAC [abc]$/.test(t));
    // Back to the list from the toast, as a person clicks blank space.
    await clickBlankBar(page);
    await jTo(page, order[0] ?? "E2E-PAC a");
    await page.keyboard.press("Shift+j");
    await page.keyboard.press("Shift+j");
    await expect(page.locator('[data-testid="task-select"][aria-pressed="true"]')).toHaveCount(3);
    await page.keyboard.press("m");
    await page.keyboard.type("PAC House");
    await page.keyboard.press("Enter");
    await expect(toast(page, "Moved 3 tasks to E2E-PAC Household")).toBeVisible();
    await expect(toast(page, /^Moved 3 tasks(\s*Undo)?$/)).toHaveCount(0);
  });
});

test.describe("ticks and their toasts", () => {
  test("quick ticks share a toast, Ctrl+Z takes back only the last; a tick 4 s later gets a toast of its own", async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    const list = await createList(page, "E2E-PAC Shop");
    for (const t of ["eggs", "flour", "sugar", "salt"]) await createTask(page, { list, title: `E2E-PAC ${t}` });
    await page.goto(`/i/${list}`);
    await expect(row(page, "E2E-PAC salt")).toBeVisible({ timeout: TIMEOUTS.navigation });
    for (const t of ["eggs", "flour", "sugar"]) await row(page, `E2E-PAC ${t}`).getByRole("checkbox").click();
    await expect(toast(page, "3 tasks completed")).toBeVisible();
    await expect.poll(async () => (await tasksNamed(page, "E2E-PAC ")).filter((t) => t.completed).length, { timeout: 10_000 }).toBe(3);
    await page.locator("main").click({ position: { x: 5, y: 300 } });
    await page.keyboard.press("Control+z");
    await expect.poll(async () => (await tasksNamed(page, "E2E-PAC ")).filter((t) => t.completed).map((t) => t.title).sort(), { timeout: 10_000 }).toEqual(["E2E-PAC eggs", "E2E-PAC flour"]);
    // The toast now counts what its Undo still takes back.
    await expect(toast(page, "2 tasks completed")).toBeVisible();
    await page.waitForTimeout(4_500);
    await row(page, "E2E-PAC salt").getByRole("checkbox").click();
    await expect(toast(page, "Completed “E2E-PAC salt”")).toBeVisible();
    await expect(toast(page, "3 tasks completed")).toHaveCount(0);
  });

  test("X, X on a row: the Completed toast goes with the tick", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    const list = await createList(page, "E2E-PAC Twice");
    await createTask(page, { list, title: "E2E-PAC twice" });
    await page.goto(`/i/${list}`);
    await expect(row(page, "E2E-PAC twice")).toBeVisible({ timeout: TIMEOUTS.navigation });
    await clickBlankBar(page);
    await page.keyboard.press("j");
    await page.keyboard.press("x");
    await expect(toast(page, "Completed “E2E-PAC twice”")).toBeVisible();
    await page.keyboard.press("x");
    await expect(toast(page, "Completed “E2E-PAC twice”")).toHaveCount(0);
  });
});

test.describe("the filter menu stays open", () => {
  test("All tasks: This week and a tag in one trip", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    const list = await createList(page, "E2E-PAC Money");
    await createTask(page, { list, title: "E2E-PAC invoice", dueDate: isoDay(0), tag: "r10finance" });
    await page.goto("/tasks/all");
    await expect(row(page, "E2E-PAC invoice")).toBeVisible({ timeout: TIMEOUTS.navigation });
    await page.getByRole("button", { name: /^Filter/ }).click();
    const menu = page.getByRole("menu");
    await menu.getByText("This week", { exact: true }).click();
    await expect(menu).toBeVisible();
    await menu.getByText("r10finance", { exact: true }).click();
    await expect(menu).toBeVisible();
    await expect(page.getByRole("button", { name: /^Filter/ })).toHaveAccessibleName("Filter: 2 applied");
  });

  test("a saved view changes in place and the menu stays open for a second pick", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    await page.getByRole("treeitem", { name: /^Due this week/ }).click();
    await expect(page).toHaveURL(/view=/);
    await page.getByRole("button", { name: /^Filter/ }).click();
    const menu = page.getByRole("menu");
    await menu.getByText("High", { exact: true }).click();
    await page.waitForTimeout(1500);
    await expect(menu).toBeVisible();
    await menu.getByText("Medium", { exact: true }).click();
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    // Put the starter view back as it was.
    await page.getByRole("button", { name: /^Filter/ }).click();
    await menu.getByText("High", { exact: true }).click();
    await menu.getByText("Medium", { exact: true }).click();
    await page.keyboard.press("Escape");
  });
});
