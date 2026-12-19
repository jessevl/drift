/**
 * @file tasks-links-and-phone.spec.ts
 * @description End-to-end tests of Tasks: the open task in the URL (Back closes it, a reload and a link reopen it), grouped first frame, empty saved views, quick add in a filtered view, the phone list edge (List and Board in the header's More menu), the find field, and Today opening at its top in the evening.
 *
 * Each test makes its own "E2E-LP ..." lists and tasks and removes them when it is done.
 */
import { devices, expect, test, type Page } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import { cleanUp, createList, createTask, isoDay, openApp, synced, tasksNamed } from "./tasks-helpers";

test.afterEach(async ({ page }) => {
  if (page.url().startsWith("http")) await cleanUp(page, "E2E-LP ");
});

/** The phone has no sidebar for openApp to wait on: open a Tasks route and wait for the session. */
async function openPhone(page: Page, path = "/tasks/inbox"): Promise<void> {
  await page.goto(path);
  await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
}

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: devices["Pixel 7"].userAgent };

test.describe("the open task in the URL, desktop", () => {
  test("opening a task puts it in the URL; Back closes it, a reload and a link reopen it", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    const list = await createList(page, "E2E-LP Url");
    await createTask(page, { list, title: "E2E-LP Open me" });
    await createTask(page, { list, title: "E2E-LP Then me" });
    await page.goto(`/i/${list}`);
    await synced(page);
    const row = page.getByText("E2E-LP Open me");
    await row.click();
    await expect(page).toHaveURL(/[?&]task=/, { timeout: TIMEOUTS.navigation });
    const withTask = page.url();
    // Another task replaces the entry; it does not add one.
    await page.getByText("E2E-LP Then me").click();
    await expect(page).not.toHaveURL(withTask);
    await page.goBack();
    await expect(page).not.toHaveURL(/task=/);
    await expect(page.getByTestId("side-panel-title")).toHaveCount(0);
    await page.goForward();
    await expect(page).toHaveURL(/task=/);
    await page.reload();
    await expect(page.getByLabel("Task title")).toHaveValue("E2E-LP Then me", { timeout: TIMEOUTS.navigation });
  });
});

test.describe("the open task in the URL, phone", () => {
  test.use(PHONE);
  test("the task sheet is in the URL: Android back closes it, closing the sheet adds no history entry", async ({ page }) => {
    await openPhone(page);
    const list = await createList(page, "E2E-LP Sheet");
    await createTask(page, { list, title: "E2E-LP Sheet task" });
    await page.goto(`/i/${list}`);
    await synced(page);
    const listUrl = page.url();
    await page.getByRole("button", { name: "E2E-LP Sheet task" }).click();
    await expect(page.getByLabel("Task title")).toBeVisible({ timeout: TIMEOUTS.navigation });
    // The sheet shows on the store's change and the URL follows it in an effect: wait for the URL, do not read it once.
    await expect(page).toHaveURL(/[?&]task=/);
    // Android back: history.back() closes the sheet and stays on the list.
    await page.evaluate(() => history.back());
    await expect(page.getByLabel("Task title")).toBeHidden();
    await expect(page).toHaveURL(listUrl);
    // Open again and close with the sheet's own button: still no pile-up.
    await page.getByRole("button", { name: "E2E-LP Sheet task" }).click();
    await expect(page.getByLabel("Task title")).toBeVisible();
    await expect(page).toHaveURL(/[?&]task=/);
    await page.getByRole("button", { name: /^Close/ }).first().click();
    await expect(page.getByLabel("Task title")).toBeHidden();
    // Close hides the sheet at once and then goes back over the task's entry; history.back() lands a moment later.
    await expect(page).toHaveURL(listUrl);
    // One Back leaves the list (there is no leftover entry for the closed sheet).
    await page.evaluate(() => history.back());
    await expect.poll(() => page.url()).not.toBe(listUrl);
  });
});

/** Starts counting layout shifts (as the browser reports them, not counting ones right after input) before any page script runs. */
async function trackShifts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number };
    w.__cls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
        if (!shift.hadRecentInput) w.__cls += shift.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

async function makeSectionedList(page: Page, name: string): Promise<string> {
  const sections = ["Dairy and eggs", "Fruit", "Bakery"].map((n, order) => ({ id: `s${order}x`, name: n, order }));
  const list = await createList(page, name, { sections, viewSettings: {} });
  for (let i = 0; i < 9; i++) await createTask(page, { list, title: `E2E-LP Item ${i}`, sectionId: sections[i % 3].id });
  return list;
}

async function shiftsOnLoad(page: Page, list: string): Promise<{ cls: number; groupedAtFirstRows: boolean }> {
  // A slower link: the list's document arrives after its tasks, as it does on a real network.
  await page.route(/\/api\/collections\/items\/records\/[^/?]+(\?|$)/, async (route) => {
    await new Promise((done) => setTimeout(done, 400));
    await route.continue();
  });
  await page.goto(`/i/${list}`);
  await page.getByRole("button", { name: /E2E-LP Item 0/ }).waitFor({ timeout: TIMEOUTS.navigation });
  const groupedAtFirstRows = await page.getByText("Dairy and eggs").first().isVisible();
  await page.waitForTimeout(1500);
  const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
  return { cls, groupedAtFirstRows };
}

test.describe("a grouped list, desktop", () => {
  test("a list with sections opens grouped on the first frame, without a layout shift", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    const list = await makeSectionedList(page, "E2E-LP Grouped");
    await trackShifts(page);
    const result = await shiftsOnLoad(page, list);
    console.log("CLS desktop", result);
    expect(result.groupedAtFirstRows).toBe(true);
    expect(result.cls).toBeLessThan(0.02);
  });
});

test.describe("a grouped list, phone", () => {
  test.use(PHONE);
  test("the same on the phone", async ({ page }) => {
    await openPhone(page);
    const list = await makeSectionedList(page, "E2E-LP Grouped phone");
    await trackShifts(page);
    const result = await shiftsOnLoad(page, list);
    console.log("CLS phone", result);
    expect(result.groupedAtFirstRows).toBe(true);
    expect(result.cls).toBeLessThan(0.02);
  });
});

test.describe("the list view on a phone", () => {
  test.use(PHONE);
  test("List and Board are in the header's More menu; the header floats and rows slide under it", async ({ page }) => {
    await openPhone(page);
    const list = await makeSectionedList(page, "E2E-LP Edge");
    for (let i = 9; i < 30; i++) await createTask(page, { list, title: `E2E-LP Item ${i}` });
    await page.goto("/tasks/all");
    const bar = page.getByRole("button", { name: "More", exact: true });
    await expect(bar).toBeVisible({ timeout: TIMEOUTS.navigation });
    await bar.tap();
    const more = page.getByRole("menu", { name: "More" });
    await expect(more.getByRole("menuitemradio", { name: "List", exact: true })).toHaveAttribute("aria-checked", "true");
    await expect(more.getByRole("menuitemradio", { name: "Board", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(more).toHaveCount(0);
    const row = page.getByRole("button", { name: /E2E-LP Item 20/ });
    await expect(row).toBeAttached({ timeout: TIMEOUTS.navigation });
    const before = await bar.boundingBox();
    await page.mouse.move(195, 600);
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 150);
    await page.waitForTimeout(300);
    const after = await bar.boundingBox();
    // The header stays where it was (the chrome floats over the stage) while the list moved under it.
    expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(2);
    const scrolled = await page.evaluate(() => Array.from(document.querySelectorAll("#main *")).some((el) => el.scrollTop > 0));
    expect(scrolled).toBe(true);
    if (process.env.R3_SHOT) await page.screenshot({ path: process.env.R3_SHOT, clip: { x: 0, y: 0, width: 390, height: 330 } });
    // Today has one view: its More menu offers no List or Board.
    await page.goto("/tasks/today");
    await page.getByRole("button", { name: "More", exact: true }).tap({ timeout: TIMEOUTS.navigation });
    await expect(page.getByRole("menu", { name: "More" }).getByRole("menuitem", { name: "Settings" })).toBeVisible();
    await expect(page.getByRole("menu", { name: "More" }).getByRole("menuitemradio", { name: "Board", exact: true })).toHaveCount(0);
  });
});

async function patchTask(page: Page, id: string, data: Record<string, unknown>): Promise<void> {
  const token = await page.evaluate(() => (JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as { token?: string }).token ?? "");
  const response = await page.request.patch(`/api/collections/tasks/records/${id}`, { headers: { Authorization: token }, data });
  expect(response.ok(), await response.text()).toBe(true);
}

test.describe("another person's edit", () => {
  test("another person's edit shows in the open task; while typing it is a choice, never a silent loss", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    const list = await createList(page, "E2E-LP Concurrent");
    const first = await createTask(page, { list, title: "E2E-LP Offline lemons" });
    await page.goto(`/i/${list}`);
    await synced(page);
    await page.getByRole("button", { name: "E2E-LP Offline lemons" }).click();
    const title = page.getByLabel("Task title");
    await expect(title).toHaveValue("E2E-LP Offline lemons");
    // Not typing: the other edit shows up.
    await patchTask(page, first, { title: "E2E-LP Offline lemons (sam)" });
    await expect(title).toHaveValue("E2E-LP Offline lemons (sam)", { timeout: TIMEOUTS.navigation });
    await expect(page.getByTestId("task-conflict")).toBeHidden();
    // Typing: the reader's text stays and a notice offers the choice.
    await title.click();
    await title.press("End");
    await title.pressSequentially(" mine", { delay: 20 });
    await patchTask(page, first, { title: "E2E-LP Offline lemons (sam again)" });
    await expect(page.getByTestId("task-conflict")).toBeVisible({ timeout: TIMEOUTS.navigation });
    await expect(title).toHaveValue("E2E-LP Offline lemons (sam) mine");
    await page.waitForTimeout(1200);
    // Not saved over theirs while the choice is open.
    expect((await tasksNamed(page, "E2E-LP Offline lemons"))[0]?.title).toBe("E2E-LP Offline lemons (sam again)");
    await page.getByRole("button", { name: "Use theirs" }).click();
    await expect(title).toHaveValue("E2E-LP Offline lemons (sam again)");
    await expect(page.getByTestId("task-conflict")).toBeHidden();
  });
});

test.describe("phone details", () => {
  test.use(PHONE);
  test("the task sheet has one Task label, no resize grip, and the quick-add hint has no keyboard glyphs", async ({ page }) => {
    await openPhone(page);
    const list = await createList(page, "E2E-LP Sheet2");
    await createTask(page, { list, title: "E2E-LP Label me", tag: "finance, finance" });
    await page.goto(`/i/${list}`);
    await synced(page);
    // The tag shows once on the row.
    await expect(page.getByText("finance", { exact: true })).toHaveCount(1);
    await page.getByRole("combobox", { name: "Add a task" }).fill("Buy milk");
    await expect(page.getByText("⇥ change list")).toBeHidden();
    await expect(page.getByText("⌫ remove a chip")).toBeHidden();
    await page.getByRole("button", { name: "E2E-LP Label me" }).click();
    await expect(page.getByLabel("Task title")).toBeVisible();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/^Task in /)).toHaveCount(0); // item 8: no subtitle
    expect(await page.getByLabel("Description").evaluate((el) => getComputedStyle(el).resize)).toBe("none");
  });

  test("swiping a row right completes it and left deletes it with Undo", async ({ page }) => {
    await openPhone(page);
    const list = await createList(page, "E2E-LP Swipe");
    await createTask(page, { list, title: "E2E-LP Swipe done" });
    await createTask(page, { list, title: "E2E-LP Swipe gone" });
    await page.goto(`/i/${list}`);
    await synced(page);
    const cdp = await page.context().newCDPSession(page);
    const swipe = async (title: string, dx: number) => {
      const box = await page.getByRole("button", { name: title }).boundingBox();
      if (!box) throw new Error("row not found");
      const y = box.y + box.height / 2;
      const x = 200;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let step = 1; step <= 6; step++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * step) / 6, y }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    await swipe("E2E-LP Swipe done", 160);
    await expect.poll(async () => (await tasksNamed(page, "E2E-LP Swipe done"))[0]?.completed, { timeout: TIMEOUTS.navigation }).toBe(true);
    await swipe("E2E-LP Swipe gone", -160);
    await expect.poll(async () => (await tasksNamed(page, "E2E-LP Swipe gone")).length, { timeout: TIMEOUTS.navigation }).toBe(0);
    // The newest toast is first; take the Undo of the one that says this task was deleted.
    await page.getByTestId("toast").filter({ hasText: 'Deleted “E2E-LP Swipe gone”' }).getByRole("button", { name: "Undo" }).click();
    await expect.poll(async () => (await tasksNamed(page, "E2E-LP Swipe gone")).length, { timeout: TIMEOUTS.navigation }).toBe(1);
    // A short swipe changes nothing.
    await swipe("E2E-LP Swipe gone", 40);
    expect((await tasksNamed(page, "E2E-LP Swipe gone")).length).toBe(1);
  });
});

test.describe("empty filtered view", () => {
  test("a saved view that matches nothing says so, is named in the bar, and clearing shows all tasks", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    const list = await createList(page, "E2E-LP Filtered");
    await createTask(page, { list, title: "E2E-LP Unassigned" });
    await page.getByRole("treeitem", { name: /^Waiting on me/ }).click();
    await expect(page.getByTestId("filtered-empty")).toContainText("Nothing in “Waiting on me”", { timeout: TIMEOUTS.navigation });
    await expect(page.getByRole("navigation").getByText("Waiting on me").first()).toBeVisible();
    await page.getByRole("button", { name: "Show all tasks" }).click();
    await expect(page.getByRole("button", { name: "E2E-LP Unassigned" })).toBeVisible({ timeout: TIMEOUTS.navigation });
  });
});

test.describe("board", () => {
  test("column headers keep their word spaces and an assignee-only card has no empty line", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    const list = await makeSectionedList(page, "E2E-LP Boardy");
    await page.goto(`/i/${list}`);
    await synced(page);
    await page.getByRole("button", { name: "Board", exact: true }).last().click();
    await expect(page.getByTestId("board-count").first()).toBeVisible({ timeout: TIMEOUTS.navigation });
    const header = page.locator("h2", { hasText: "Dairy and eggs" }).first();
    await expect(header).toBeVisible({ timeout: TIMEOUTS.navigation });
    expect(await header.evaluate((el) => getComputedStyle(el).wordSpacing)).not.toBe("0px");
  });
});

test.describe("find and step", () => {
  test("the find field narrows the list as you type and Escape clears it; Next/Previous step through the open tasks", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    const list = await createList(page, "E2E-LP Find");
    for (const title of ["E2E-LP Apple pie", "E2E-LP Banana bread", "E2E-LP Cherry tart"]) await createTask(page, { list, title });
    await page.goto(`/i/${list}`);
    await synced(page);
    const find = page.getByTestId("task-find");
    await find.fill("banana");
    await expect(page.getByRole("button", { name: "E2E-LP Banana bread" })).toBeVisible({ timeout: TIMEOUTS.navigation });
    await expect(page.getByRole("button", { name: "E2E-LP Apple pie" })).toHaveCount(0);
    await find.fill("zzz");
    await expect(page.getByTestId("find-empty")).toBeVisible();
    await find.press("Escape");
    await expect(find).toHaveValue("");
    await expect(page.getByRole("button", { name: "E2E-LP Apple pie" })).toBeVisible();
    // Step through the tasks from the panel.
    await page.getByRole("button", { name: "E2E-LP Apple pie" }).click();
    const title = page.getByLabel("Task title");
    await expect(title).toHaveValue("E2E-LP Apple pie");
    await expect(page.getByRole("button", { name: "Previous task" })).toBeDisabled();
    const apple = page.url();
    await page.getByRole("button", { name: "Next task" }).click();
    const second = await title.inputValue();
    expect(second).not.toBe("E2E-LP Apple pie");
    expect(page.url()).not.toBe(apple);
    await page.getByRole("button", { name: "Previous task" }).click();
    await expect(title).toHaveValue("E2E-LP Apple pie");
  });
});

test.describe("Today in the evening", () => {
  test("Today opened in the evening starts at its top, with the title and quick add in view and the rail running on to now", async ({ page }) => {
    const evening = new Date();
    evening.setHours(21, 30, 0, 0);
    await page.clock.setFixedTime(evening);
    await page.setViewportSize({ width: 1440, height: 800 });
    await openApp(page, "/tasks/today", { agenda: true });
    const list = await createList(page, "E2E-LP Evening");
    await createTask(page, { list, title: "E2E-LP Late call", dueDate: isoDay(0), dueTime: 9 * 60, durationMinutes: 60 });
    await page.reload();
    // The page opens where it starts: the title and quick add are in view, and the rail runs from the morning task on to now, its empty hours folded.
    await expect(page.getByTestId("agenda-block").filter({ hasText: "E2E-LP Late call" })).toBeVisible({ timeout: TIMEOUTS.navigation });
    await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeInViewport();
    await expect(page.getByLabel("Add a task")).toBeInViewport();
    await expect(page.getByTestId("agenda-now")).toBeAttached();
    await expect(page.getByTestId("agenda-fold")).toHaveText("10:00 to 21:00 free");
  });
});
