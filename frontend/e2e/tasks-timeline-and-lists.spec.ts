/**
 * @file tasks-timeline-and-lists.spec.ts
 * @description End-to-end tests of Tasks: timeline blocks in two lanes (title first, tooltip, a busier stretch behind "+N"), Undo of a timeline drag and resize, time-of-day order inside a day, "changed by Sam" markers across two browser contexts, the other-workspace list link, long titles in To do, the section a quick add remembers, the repeat menu without an icon gutter, the phone schedule list, the sticky schedule rail and the soft list edge on the shared material, the Move picker answering at once, and the counts that say what they count.
 *
 * Each test makes its own "E2E-B ..." lists and tasks and removes them when it is done.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { TEST_USER, TIMEOUTS, login } from "./test-config";
import { startOwnServer } from "./own-server";
import { cleanUp, createList, createTask, isoDay, openApp, synced, tasksNamed, timelineY } from "./tasks-helpers";

test.beforeEach(async ({ page }) => {
  const morning = new Date();
  morning.setHours(10, 0, 0, 0);
  await page.clock.setFixedTime(morning);
  await page.setViewportSize({ width: 1280, height: 960 });
});

test.afterEach(async ({ page }) => {
  // The tests with a server of their own leave the shared page blank.
  if (page.url().startsWith("http")) await cleanUp(page, "E2E-B ");
});

async function timeOf(page: Page, title: string) {
  const response = await page.request.get("/api/collections/tasks/records", { headers: { Authorization: await token(page) }, params: { filter: `title = '${title}'`, fields: "dueDate,dueTime,durationMinutes" } });
  const [task] = ((await response.json()) as { items: Array<{ dueDate: string; dueTime: number | null; durationMinutes: number }> }).items;
  return task;
}

async function token(page: Page): Promise<string> {
  return page.evaluate(() => (JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as { token?: string }).token ?? "");
}

test("blocks in lanes keep their title readable (wrapped, never cut), with the full title and the times in the tooltip; three at once put two behind +2", async ({ page }) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-B Lanes");
  const titles = ["E2E-B Interview with the product designer candidate", "E2E-B Clean the oven thoroughly this afternoon", "E2E-B Close the loop on ticket 4821 and reply"];
  for (const title of titles) await createTask(page, { list, title, dueDate: isoDay(0), dueTime: 14 * 60, durationMinutes: 30 });
  await page.reload();
  await synced(page);
  // The rail has two lanes: with three at once, one block in the first and the other two behind "+2" in the second, listed by its menu.
  const more = page.getByTestId("agenda-more");
  await expect(more).toHaveText("+2", { timeout: TIMEOUTS.login });
  await expect(page.getByTestId("agenda-block")).toHaveCount(1);
  await more.click();
  const menu = page.getByRole("menu", { name: "More tasks at this time" });
  await expect(menu.getByRole("menuitem")).toHaveCount(2);
  for (const title of titles) await expect(menu.getByRole("menuitem", { name: new RegExp(title) }).or(page.getByTestId("agenda-block").filter({ hasText: title }))).toBeVisible();
  await page.keyboard.press("Escape");
  // Two at the same time share the rail side by side, each in a lane of its own.
  await cleanUp(page, "E2E-B Close the loop");
  await expect(more).toHaveCount(0, { timeout: TIMEOUTS.login });
  for (const title of titles.slice(0, 2)) {
    const block = page.getByTestId("agenda-block").filter({ hasText: title });
    await expect(block).toBeVisible({ timeout: TIMEOUTS.login });
    // The full title and the time span are the tooltip.
    await expect(block).toHaveAttribute("title", new RegExp(`${title} · 14:00 to 14:30`));
    // Two lanes: the title is the first thing, has room, and wraps over two lines instead of ending in an ellipsis.
    const span = block.locator("button:not([role=checkbox]) span").first();
    const box = await span.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(60);
    expect(await span.evaluate((el) => getComputedStyle(el).textOverflow)).not.toBe("ellipsis");
    expect(await span.evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(false);
    // No time text beside the title in a lane.
    await expect(block.getByText("14:00 to 14:30")).toBeHidden();
  }
});

test("a timeline resize and a drag each toast with Undo, and Cmd/Ctrl+Z puts back the exact time and length", async ({ page }) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-B Undo");
  await createTask(page, { list, title: "E2E-B Undo me", dueDate: isoDay(0), dueTime: 9 * 60 + 15, durationMinutes: 45 });
  await page.reload();
  await synced(page);
  const block = page.getByTestId("agenda-block").filter({ hasText: "E2E-B Undo me" });
  await expect(block).toBeVisible({ timeout: TIMEOUTS.login });
  await block.hover();
  const handle = block.getByTestId("agenda-resize");
  const box = await handle.boundingBox();
  if (!box) throw new Error("no handle");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 1 + 32, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await timeOf(page, "E2E-B Undo me"))?.durationMinutes, { timeout: 10_000 }).toBe(75);
  await expect(page.getByText(/Changed “E2E-B Undo me” to 75 minutes/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" }).first()).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await timeOf(page, "E2E-B Undo me"))?.durationMinutes, { timeout: 10_000 }).toBe(45);
  expect((await timeOf(page, "E2E-B Undo me"))?.dueTime).toBe(9 * 60 + 15);

  // A drag an hour down (the rail runs from the task's hour on to now, 10:00), then the toast's Undo button.
  const at = await block.boundingBox();
  if (!at) throw new Error("no block");
  const hour = (await timelineY(page, 10 * 60 + 15)) - (await timelineY(page, 9 * 60 + 15));
  await page.mouse.move(at.x + 60, at.y + 10);
  await page.mouse.down();
  await page.mouse.move(at.x + 60, at.y + 10 + hour, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await timeOf(page, "E2E-B Undo me"))?.dueTime, { timeout: 10_000 }).toBe(10 * 60 + 15);
  await page.getByText(/Moved “E2E-B Undo me” to 10:15/).locator('xpath=ancestor::*[.//button[normalize-space()="Undo"]][1]').getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(async () => (await timeOf(page, "E2E-B Undo me"))?.dueTime, { timeout: 10_000 }).toBe(9 * 60 + 15);
  expect((await timeOf(page, "E2E-B Undo me"))?.durationMinutes).toBe(45);
});

test("inside a day a list sorted by due date shows timed tasks in time order and the timeless ones after", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-B Order");
  const day = isoDay(3);
  await createTask(page, { list, title: "E2E-B none", dueDate: day, order: 1 });
  await createTask(page, { list, title: "E2E-B late", dueDate: day, dueTime: 16 * 60 + 45, order: 2 });
  await createTask(page, { list, title: "E2E-B early", dueDate: day, dueTime: 14 * 60 + 15, order: 3 });
  await createTask(page, { list, title: "E2E-B mid", dueDate: day, dueTime: 15 * 60 + 15, order: 4 });
  await page.goto(`/i/${list}`);
  await synced(page);
  await expect(page.getByTestId("task-row").filter({ hasText: "E2E-B mid" })).toBeVisible({ timeout: TIMEOUTS.login });
  await expect(page.getByRole("button", { name: /^Sort/ })).toHaveAccessibleName(/^Sort: Due date/);
  const order = await page.getByTestId("task-row").evaluateAll((rows) => rows.map((row) => /E2E-B (none|late|early|mid)/.exec(row.textContent ?? "")?.[1]));
  expect(order).toEqual(["early", "mid", "late", "none"]);
});

/** A server of its own with two people on it: demo, signed in on `demo`, and Sam, a member of demo's workspace with a workspace of his own too, signed in in a second browser context. */
async function twoPeople(browser: Browser) {
  const server = await startOwnServer();
  const demoContext = await browser.newContext({ baseURL: server.url });
  const demo = await demoContext.newPage();
  await login(demo, TEST_USER);
  await synced(demo);
  const email = "sam@drift.example";
  const password = "drift-e2e-sam-1";
  const samContext = await browser.newContext({ baseURL: server.url });
  const samPage = await samContext.newPage();
  const created = await samPage.request.post("/api/collections/users/records", { data: { email, password, passwordConfirm: password, name: "Sam" } });
  expect(created.ok(), await created.text()).toBe(true);
  const samId = ((await created.json()) as { id: string }).id;
  const workspace = await demo.evaluate(() => (JSON.parse(localStorage.getItem("drift-workspace") ?? "{}") as { state?: { currentWorkspaceId?: string } }).state?.currentWorkspaceId ?? "");
  const added = await demo.request.post("/api/collections/workspace_members/records", { headers: { Authorization: await token(demo) }, data: { user: samId, workspace, role: "member" } });
  expect(added.ok(), await added.text()).toBe(true);
  await login(samPage, { email, password });
  const samToken = await token(samPage);
  return {
    demo,
    sam: samPage,
    patch: async (id: string, data: Record<string, unknown>) => {
      const res = await samPage.request.patch(`/api/collections/tasks/records/${id}`, { headers: { Authorization: samToken }, data });
      expect(res.ok(), await res.text()).toBe(true);
    },
    stop: async () => {
      await server.stop();
      await demoContext.close().catch(() => undefined);
      await samContext.close().catch(() => undefined);
    },
  };
}

test.describe.configure({ timeout: 90_000 });

test("a list shows a quiet 'changed by Sam' marker on rows Sam changed while demo was elsewhere, cleared once seen, and none on demo's own changes", async ({ browser }) => {
  const people = await twoPeople(browser);
  try {
    const page = people.demo;
    const list = await createList(page, "E2E-B Shared");
    await createList(page, "E2E-B Elsewhere");
    const a = await createTask(page, { list, title: "E2E-B sam moves this", dueDate: isoDay(5) });
    const b = await createTask(page, { list, title: "E2E-B sam ticks this", dueDate: isoDay(5) });
    await createTask(page, { list, title: "E2E-B untouched", dueDate: isoDay(6) });
    const own = await createTask(page, { list, title: "E2E-B my own change", dueDate: isoDay(7) });
    await page.goto("/tasks/inbox");
    await synced(page);
    const rowOf = (title: string) => page.getByTestId("task-row").filter({ hasText: title });
    await page.getByRole("treeitem", { name: /^E2E-B Shared/ }).click();
    await expect(rowOf("E2E-B untouched")).toBeVisible({ timeout: TIMEOUTS.login });
    await expect(page.getByTestId("changed-by")).toHaveCount(0);
    // Demo goes elsewhere (an in-app move marks the list as seen), Sam changes a date and completes a task, and demo makes one change of their own.
    await page.getByRole("treeitem", { name: /^E2E-B Elsewhere/ }).click();
    await page.waitForTimeout(600);
    await people.patch(a, { dueDate: isoDay(9) });
    await people.patch(b, { completed: true, completedAt: new Date().toISOString() });
    const mine = await page.request.patch(`/api/collections/tasks/records/${own}`, { headers: { Authorization: await token(page) }, data: { dueDate: isoDay(8) } });
    expect(mine.ok()).toBe(true);
    await page.waitForTimeout(800);
    await page.getByRole("treeitem", { name: /^E2E-B Shared/ }).click();
    await expect(rowOf("E2E-B sam moves this").getByTestId("changed-by")).toHaveText("changed by Sam", { timeout: TIMEOUTS.login });
    await expect(rowOf("E2E-B my own change").getByTestId("changed-by")).toHaveCount(0);
    await expect(rowOf("E2E-B untouched").getByTestId("changed-by")).toHaveCount(0);
    // Seen: leaving the list and coming back shows nothing.
    await page.getByRole("treeitem", { name: /^E2E-B Elsewhere/ }).click();
    await page.waitForTimeout(600);
    await page.getByRole("treeitem", { name: /^E2E-B Shared/ }).click();
    await expect(rowOf("E2E-B untouched")).toBeVisible();
    await page.waitForTimeout(1200);
    await expect(page.getByTestId("changed-by")).toHaveCount(0);
  } finally {
    await people.stop();
  }
});

test("a list link opened from another workspace says so and offers the switch", async ({ browser }) => {
  const people = await twoPeople(browser);
  try {
    const list = await createList(people.demo, "E2E-B Linked");
    // A first sign-in opens the workspace Sam was invited to, so he goes to his own one first; the link is to a list of the demo workspace.
    // Demo's workspace is called Personal too; Sam's own is the one he owns.
    const own = people.sam.getByRole("list", { name: "Workspaces" }).getByRole("button").filter({ hasText: "Personal" }).filter({ hasText: "Owner" });
    await people.sam.getByRole("button", { name: /^Account/ }).click();
    await own.click();
    await people.sam.getByRole("button", { name: /^Account/ }).click();
    await expect(own).toHaveAttribute("aria-current", "true");
    await people.sam.keyboard.press("Escape");
    await people.sam.goto(`/i/${list}`);
    await expect(people.sam.getByText(/is in (the workspace|another workspace)/)).toBeVisible({ timeout: TIMEOUTS.login });
    await expect(people.sam.getByText("No tasks in this list")).toHaveCount(0);
    await expect(people.sam.getByRole("button", { name: /switch/i })).toBeVisible();
  } finally {
    await people.stop();
  }
});

test("a long unbroken word in a To do title stays inside its row", async ({ page }) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-B Long");
  const title = `E2E-B https://example.com/${"averylongpathsegment".repeat(6)}`;
  await createTask(page, { list, title, dueDate: isoDay(0) });
  await page.reload();
  await synced(page);
  const row = page.getByTestId("anytime-row").filter({ hasText: "E2E-B https" });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
  const fits = await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= (el.closest("[data-testid=anytime-drop]")?.getBoundingClientRect().right ?? 0) + 1);
  expect(fits).toBe(true);
});

test("a task typed into a list with sections lands in the section of the last one added", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-B Aisles", { sections: [{ id: "aisleone", name: "Produce", order: 0 }, { id: "aisletwo", name: "Dairy", order: 1 }], viewSettings: {} });
  await createTask(page, { list, title: "E2E-B seed produce", sectionId: "aisleone" });
  await page.goto(`/i/${list}`);
  await synced(page);
  await expect(page.getByRole("heading", { name: /produce/i })).toBeVisible({ timeout: TIMEOUTS.login });
  // The section's plus adds the first task there; the next one, typed in the top line, goes to the same section.
  await page.getByRole("button", { name: /add .*to dairy|add task to dairy/i }).first().click();
  await page.getByPlaceholder("Task title").fill("E2E-B first apple");
  await page.getByRole("button", { name: "Create task" }).click();
  await expect.poll(async () => (await tasksNamed(page, "E2E-B first apple"))[0]?.sectionId).toBe("aisletwo");
  await page.getByPlaceholder(/add a task/i).first().fill("E2E-B then milk");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await tasksNamed(page, "E2E-B then milk"))[0]?.sectionId).toBe("aisletwo");
});

test("the repeat menu has no empty icon gutter", async ({ page }) => {
  await openApp(page, "/tasks/all");
  const list = await createList(page, "E2E-B Repeat");
  await createTask(page, { list, title: "E2E-B no repeat yet", dueDate: isoDay(1) });
  await page.reload();
  await synced(page);
  await page.getByTestId("task-row").filter({ hasText: "E2E-B no repeat yet" }).getByRole("button", { name: /^E2E-B no repeat yet/ }).click();
  await page.getByRole("button", { name: "Add repeat" }).click();
  const daily = page.getByText("Daily", { exact: true });
  await expect(daily).toBeVisible();
  const menu = page.locator(".float-surface", { hasText: "Weekdays" }).last();
  const gap = await daily.evaluate((el, menuEl) => el.getBoundingClientRect().left - (menuEl as HTMLElement).getBoundingClientRect().left, await menu.elementHandle());
  expect(gap).toBeLessThan(24);
});

test("a weekly repeat reads the same on every row, with its weekday", async ({ page }) => {
  await openApp(page, "/tasks/all");
  const list = await createList(page, "E2E-B Weekly");
  const due = isoDay(1);
  const day = new Date(`${due}T12:00:00`).getDay();
  await createTask(page, { list, title: "E2E-B weekly bare", dueDate: due, recurrence: { type: "weekly", interval: 1, endType: "never", anchorDate: due } });
  await createTask(page, { list, title: "E2E-B weekly named", dueDate: due, recurrence: { type: "weekly", interval: 1, endType: "never", anchorDate: due, weekDays: [day] } });
  await page.reload();
  await synced(page);
  const pills = async (title: string) => (await page.getByTestId("task-row").filter({ hasText: title }).innerText()).match(/Weekly[^\n]*/)?.[0];
  await expect.poll(() => pills("E2E-B weekly bare"), { timeout: TIMEOUTS.login }).toMatch(/^Weekly on \w{3}$/);
  expect(await pills("E2E-B weekly named")).toBe(await pills("E2E-B weekly bare"));
});

test("the counts say what they count", async ({ page }) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-B Counts");
  await createTask(page, { list, title: "E2E-B due now", dueDate: isoDay(0) });
  await createTask(page, { list, title: "E2E-B overdue", dueDate: isoDay(-2) });
  await page.reload();
  await synced(page);
  await expect(page.getByTestId("agenda-subline")).toHaveText(/^(\d+ to go( · about .+ of work)?|All done)$/, { timeout: TIMEOUTS.login });
  const count = page.getByRole("treeitem", { name: /^Today/ }).locator("[title]").first();
  // The row's number is the sum, so its words say both parts.
  await expect(count).toHaveAttribute("title", /^\d+ due today, \d+ overdue$/);
});

test("the schedule rail stays in view while a long To do list scrolls beside it", async ({ page }) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-B Many");
  for (let i = 0; i < 24; i++) await createTask(page, { list, title: `E2E-B many ${String(i).padStart(2, "0")}`, dueDate: isoDay(0) });
  await createTask(page, { list, title: "E2E-B many timed", dueDate: isoDay(0), dueTime: 11 * 60, durationMinutes: 30 });
  await page.reload();
  await synced(page);
  await expect(page.getByRole("heading", { name: "To do" })).toBeVisible({ timeout: TIMEOUTS.login });
  const rail = page.getByRole("region", { name: "Schedule" });
  await expect(rail.getByTestId("agenda-block").filter({ hasText: "E2E-B many timed" })).toBeVisible();
  expect(await rail.evaluate((el) => getComputedStyle(el).position)).toBe("sticky");
  await page.getByTestId("anytime-row").last().scrollIntoViewIfNeeded();
  await page.getByTestId("anytime-row").last().evaluate((el) => el.scrollIntoView({ block: "end" }));
  // The list has scrolled a long way; the rail is still under the bar, with its block in view.
  await expect.poll(async () => (await page.getByTestId("anytime-row").first().boundingBox())?.y ?? 0).toBeLessThan(0);
  await expect.poll(async () => (await rail.boundingBox())?.y ?? -1).toBeGreaterThan(40);
  expect((await rail.boundingBox())?.y ?? 999).toBeLessThan(160);
  await expect(rail.getByTestId("agenda-block").filter({ hasText: "E2E-B many timed" })).toBeInViewport();
});

test("a long list ends in a soft edge of the shared material, not a hard cut", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-B Edge");
  for (let i = 0; i < 20; i++) await createTask(page, { list, title: `E2E-B edge ${String(i).padStart(2, "0")}` });
  await page.goto(`/i/${list}`);
  await synced(page);
  await expect(page.getByTestId("task-row").first()).toBeVisible({ timeout: TIMEOUTS.login });
  const edge = page.getByTestId("scroll-edge");
  await expect(edge).toHaveCount(1);
  const style = await edge.evaluate((el) => ({ blur: getComputedStyle(el).backdropFilter, mask: getComputedStyle(el).maskImage, pos: getComputedStyle(el).position }));
  expect(style.blur).toContain("blur");
  expect(style.mask).toContain("linear-gradient");
  expect(style.pos).toBe("sticky");
  // It sticks to the foot of the list's room, where content meets the floating status line (the stage rests clear of the chrome by --stage-bottom), while rows are below it, and takes no clicks.
  const bottom = await edge.evaluate((el) => {
    const scroller = el.closest(".overflow-y-auto");
    if (!scroller) return { gap: -1, inset: 0 };
    const inset = parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
    return { gap: scroller.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom, inset };
  });
  expect(bottom.inset).toBeGreaterThan(0);
  expect(bottom.gap).toBeGreaterThanOrEqual(bottom.inset - 1);
  expect(bottom.gap).toBeLessThan(bottom.inset + 8);
  expect(await edge.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
});

test("the Move picker answers at once, even when its chunk is slow: the dialog frame shows first", async ({ page }) => {
  await openApp(page, "/tasks/all");
  const list = await createList(page, "E2E-B Move");
  await createTask(page, { list, title: "E2E-B move me", dueDate: isoDay(2) });
  await page.route(/DestinationPicker.*\.js/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.reload();
  await synced(page);
  await expect(page.getByTestId("task-row").filter({ hasText: "E2E-B move me" })).toBeVisible({ timeout: TIMEOUTS.login });
  await page.keyboard.press("j");
  const answered = page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let t0 = 0;
        addEventListener("keydown", () => (t0 = performance.now()), { capture: true, once: true });
        const observer = new MutationObserver(() => {
          if (document.querySelector("[role=dialog]")) {
            observer.disconnect();
            resolve(performance.now() - t0);
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
        setTimeout(() => resolve(-1), 5000);
      }),
  );
  await page.waitForTimeout(100);
  await page.keyboard.press("m");
  const ms = await answered;
  expect(ms).toBeGreaterThan(0);
  expect(ms).toBeLessThan(100);
  // The real picker replaces the frame when its chunk is in.
  await expect(page.getByPlaceholder(/search/i).first()).toBeVisible({ timeout: 8000 });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the phone's schedule list gives two tasks at the same time a row each, with a readable title and the start", async ({ page }) => {
    // The beforeEach of this file sets a desktop window; this test is on the phone.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/tasks/today");
    await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
    const list = await createList(page, "E2E-B Phone");
    for (const title of ["E2E-B phone one long title here", "E2E-B phone two long title here"]) await createTask(page, { list, title, dueDate: isoDay(0), dueTime: 14 * 60, durationMinutes: 30 });
    await page.reload();
    // No hour grid at 390 px, where side-by-side lanes were too narrow to read: the schedule is a list.
    await expect(page.getByRole("region", { name: "Schedule" })).toBeVisible({ timeout: TIMEOUTS.login });
    await expect(page.getByTestId("agenda-grid")).toHaveCount(0);
    for (const title of ["E2E-B phone one long title here", "E2E-B phone two long title here"]) {
      const row = page.getByTestId("schedule-row").filter({ hasText: title });
      await expect(row).toBeVisible();
      await expect(row).toContainText("14:00");
      expect((await row.getByText(title).boundingBox())?.width ?? 0).toBeGreaterThan(150);
    }
  });
});

void TEST_USER;
