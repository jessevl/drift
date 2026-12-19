/**
 * @file tasks-quick-add-and-selection.spec.ts
 * @description End-to-end tests of Tasks as the steps a person takes (keys and taps only): M then typing in the Move dialog from the Inbox, All tasks, Today, a list and a selection of three; Shift+arrows select a range and Escape lets go; a quick add in a list with sections lands in the section the last one used (else "No section", at the top) and says so when it is out of sight, with Show; a bare length, p1..p4 and "in <list>" in quick add; the toast and the selection pill do not overlap; the empty saved view; tasks at the same time keep readable titles in the phone's schedule list; Upcoming's heading, the Filter menu's edge, the phone sheet's focus, a task link on a phone.
 *
 * Each test makes its own "E2E-QA ..." lists and tasks and removes them when it is done.
 */
import { devices, expect, test, type Page } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import { cleanUp, createList, createTask, inboxId, isoDay, openApp, synced, taskRecords, tasksNamed } from "./tasks-helpers";

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: devices["Pixel 7"].userAgent };

test.afterEach(async ({ page }) => {
  if (page.url().startsWith("http")) await cleanUp(page, "E2E-QA ");
});

async function openPhone(page: Page, path = "/tasks/inbox"): Promise<void> {
  await page.goto(path);
  await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
  await synced(page);
}

/** Presses J until the keyboard is on the row of this title (the demo workspace has rows of its own above it). */
async function jTo(page: Page, title: string): Promise<void> {
  const mine = page.locator('[data-key-focus="true"]').filter({ hasText: title });
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("j");
    if ((await mine.count()) > 0) return;
  }
  throw new Error(`J never reached ${title}`);
}

async function slowDown(page: Page, rate = 4): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
}

test.describe("the Move dialog takes the keys", () => {
  test("Inbox, J, M, type Gro, Enter moves the task (on a slow machine too)", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/inbox");
    const groceries = await createList(page, "E2E-QA Groceries");
    await createTask(page, { list: await inboxId(page), title: "E2E-QA milk" });
    await page.goto("/tasks/inbox");
    await expect(page.getByTestId("task-row").filter({ hasText: "E2E-QA milk" })).toBeVisible({ timeout: TIMEOUTS.login });
    await slowDown(page, 6);
    await jTo(page, "E2E-QA milk");
    await page.keyboard.press("m");
    // A person sees the dialog open, then types.
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.type("Gro");
    await expect(page.getByPlaceholder("Search task lists")).toHaveValue("Gro");
    // The dialog may still be its loading shell here: the Enter is held until the lists are in.
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await tasksNamed(page, "E2E-QA milk"))[0]?.list, { timeout: 15_000 }).toBe(groceries);
  });

  for (const view of ["/tasks/all", "/tasks/today"]) {
    test(`M from ${view} and typing moves the task`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openApp(page, view);
      const target = await createList(page, "E2E-QA Garden");
      const from = await createList(page, "E2E-QA From");
      await createTask(page, { list: from, title: "E2E-QA rake", dueDate: isoDay(0) });
      await page.goto(view);
      await expect(page.getByText("E2E-QA rake").first()).toBeVisible({ timeout: TIMEOUTS.login });
      await jTo(page, "E2E-QA rake");
      await page.keyboard.press("m");
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.type("QA Gar");
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await tasksNamed(page, "E2E-QA rake"))[0]?.list).toBe(target);
    });
  }

  test("M in a list, with a selection of three, moves all three", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/inbox");
    const target = await createList(page, "E2E-QA Target");
    const from = await createList(page, "E2E-QA Source");
    for (const n of ["a", "b", "c"]) await createTask(page, { list: from, title: `E2E-QA item ${n}` });
    await page.goto(`/i/${from}`);
    await expect(page.getByTestId("task-row").filter({ hasText: "E2E-QA item c" })).toBeVisible({ timeout: TIMEOUTS.login });
    await page.keyboard.press("j");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowDown");
    await expect(page.getByRole("status", { name: "3 selected" })).toBeVisible();
    await page.keyboard.press("m");
    await expect(page.getByRole("dialog").getByText("Move 3 tasks to…")).toBeVisible();
    await expect(page.getByPlaceholder("Search task lists")).toBeFocused();
    await page.keyboard.type("QA Targ");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await tasksNamed(page, "E2E-QA item")).filter((t) => t.list === target).length).toBe(3);
  });
});

test("Shift+arrows select a range from the focused row, Shift+K takes one back, Escape lets go", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-QA Range");
  for (const n of ["a", "b", "c", "d"]) await createTask(page, { list, title: `E2E-QA row ${n}` });
  await page.goto(`/i/${list}`);
  await expect(page.getByTestId("task-row").filter({ hasText: "E2E-QA row d" })).toBeVisible({ timeout: TIMEOUTS.login });
  await page.keyboard.press("j");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(page.getByRole("status", { name: "2 selected" })).toBeVisible();
  await page.keyboard.press("Shift+ArrowDown");
  await expect(page.getByRole("status", { name: "3 selected" })).toBeVisible();
  await page.keyboard.press("Shift+K");
  await expect(page.getByRole("status", { name: "2 selected" })).toBeVisible();
  await page.keyboard.press("Shift+J");
  await expect(page.getByRole("status", { name: "3 selected" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("task-selection-pill")).toHaveCount(0);
});

test("a toast does not cover the selection pill", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-QA Pill");
  for (const n of ["a", "b", "c"]) await createTask(page, { list, title: `E2E-QA pill ${n}` });
  await page.goto(`/i/${list}`);
  await expect(page.getByTestId("task-row").filter({ hasText: "E2E-QA pill c" })).toBeVisible({ timeout: TIMEOUTS.login });
  await page.keyboard.press("j");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("t");
  const toast = page.getByTestId("toast").first();
  await expect(toast).toBeVisible();
  const pill = page.getByTestId("task-selection-pill");
  await expect(pill).toBeVisible();
  await page.waitForTimeout(400);
  const [t, p] = [await toast.boundingBox(), await pill.boundingBox()];
  expect(t && p && (p.y + p.height <= t.y || t.y + t.height <= p.y || p.x + p.width <= t.x || t.x + t.width <= p.x)).toBe(true);
});

test.describe("sections", () => {
  const sections = [
    { id: "r5pantry", name: "Pantry", order: 0 },
    { id: "r5produce", name: "Produce", order: 1 },
  ];
  async function shopList(page: Page): Promise<string> {
    const list = await createList(page, "E2E-QA Shop", { sections, viewSettings: {} });
    // Two loose tasks sit at the top; Pantry is long, so Produce lies far below it.
    for (let i = 0; i < 2; i++) await createTask(page, { list, title: `E2E-QA loose ${i}` });
    for (let i = 0; i < 14; i++) await createTask(page, { list, title: `E2E-QA tin ${i}`, sectionId: "r5pantry" });
    return list;
  }

  test("desktop: No section until a section is used, then that one, across a reload; Show scrolls to a row out of view", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page, "/tasks/inbox");
    const list = await shopList(page);
    await page.goto(`/i/${list}`);
    await expect(page.getByTestId("task-row").filter({ hasText: "E2E-QA loose 0" })).toBeVisible({ timeout: TIMEOUTS.login });
    const field = page.getByPlaceholder(/add a task/i).first();
    await field.fill("E2E-QA eggs");
    await expect(page.getByTestId("quick-add-lands")).toContainText("no section");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await tasksNamed(page, "E2E-QA eggs"))[0]?.sectionId ?? "").toBe("");
    // Where it landed is on screen, at the top of the list: no toast needed.
    await expect(page.getByTestId("task-row").filter({ hasText: "E2E-QA eggs" })).toBeInViewport();
    // A line that names Produce lands there and remembers it; the row is far down, so the toast offers Show.
    await field.fill("E2E-QA apples /Produce");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await tasksNamed(page, "E2E-QA apples"))[0]?.sectionId).toBe("r5produce");
    const toast = page.getByTestId("toast").filter({ hasText: "Added to E2E-QA Shop · Produce" });
    await expect(toast).toBeVisible();
    await expect(toast.getByRole("button", { name: "Undo" })).toBeVisible();
    await toast.getByRole("button", { name: "Show" }).click();
    await expect(page.getByTestId("task-row").filter({ hasText: "E2E-QA apples" })).toBeInViewport();
    // The next one goes to Produce without saying so, and so after a reload.
    await field.fill("E2E-QA pears");
    await expect(page.getByTestId("quick-add-lands")).toContainText("section Produce");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await tasksNamed(page, "E2E-QA pears"))[0]?.sectionId).toBe("r5produce");
    await page.reload();
    await expect(page.getByTestId("task-row").filter({ hasText: "E2E-QA loose 0" })).toBeVisible({ timeout: TIMEOUTS.login });
    await page.getByPlaceholder(/add a task/i).first().fill("E2E-QA plums");
    await expect(page.getByTestId("quick-add-lands")).toContainText("section Produce");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await tasksNamed(page, "E2E-QA plums"))[0]?.sectionId).toBe("r5produce");
  });

  test.describe("phone", () => {
    test.use(PHONE);
    test("Eggs in a sectioned list is confirmed with Undo and Show, and Show brings the row into view", async ({ page }) => {
      await openPhone(page);
      const list = await shopList(page);
      // The last add in Produce is remembered by this list (the device keeps it).
      await page.evaluate((id) => localStorage.setItem("drift-quick-add-sections", JSON.stringify({ [id]: "r5produce" })), list);
      await page.goto(`/i/${list}`);
      await expect(page.getByTestId("task-row").filter({ hasText: "E2E-QA loose 0" })).toBeVisible({ timeout: TIMEOUTS.login });
      await page.getByPlaceholder(/add a task/i).first().fill("E2E-QA Eggs");
      await page.keyboard.press("Enter");
      const toast = page.getByTestId("toast").filter({ hasText: "Added to E2E-QA Shop · Produce" });
      await expect(toast).toBeVisible({ timeout: TIMEOUTS.navigation });
      await expect(toast.getByRole("button", { name: "Undo" })).toBeVisible();
      await toast.getByRole("button", { name: "Show" }).tap();
      const row = page.getByTestId("task-row").filter({ hasText: "E2E-QA Eggs" });
      await expect(row).toBeInViewport();
      const box = await row.boundingBox();
      // Clear of the header and the tab bar.
      expect(box && box.y > 60 && box.y + box.height < 844 - 90).toBe(true);
    });
  });
});

test.describe("quick add reads a length, p1..p4 and in <list>", () => {
  test("45m, p1 and tomorrow become chips and the task has the length and the priority", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/inbox");
    const field = page.getByPlaceholder(/add a task/i).first();
    await field.click();
    await page.keyboard.type("E2E-QA Write report 45m p1 tomorrow ");
    await expect(page.getByTestId("quick-chip")).toHaveCount(3);
    await expect(page.getByTestId("quick-add-lands")).toContainText("for 45m");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await taskRecords(page, "E2E-QA Write report")).length).toBe(1);
    const [task] = await taskRecords(page, "E2E-QA Write report");
    expect(task).toMatchObject({ title: "E2E-QA Write report", durationMinutes: 45, priority: "High" });
  });

  test("in <list> files the task in a list of that exact name, ordinary words stay", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/inbox");
    const patch = await createList(page, "E2E-QA Patch");
    const field = page.getByPlaceholder(/add a task/i).first();
    await field.fill("E2E-QA Dig in E2E-QA Patch");
    await expect(page.getByTestId("quick-add-lands")).toContainText("E2E-QA Patch");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await tasksNamed(page, "E2E-QA Dig"))[0]?.list).toBe(patch);
    await field.fill("E2E-QA Run in the morning");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await tasksNamed(page, "E2E-QA Run in the morning")).length).toBe(1);
    expect((await tasksNamed(page, "E2E-QA Run in the morning"))[0]?.list).not.toBe(patch);
  });

  test("syntax that is not read says so: p7", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/inbox");
    await page.getByPlaceholder(/add a task/i).first().fill("E2E-QA Call bank p7");
    await expect(page.getByTestId("quick-add-unread")).toContainText("p7");
  });
});

test("an empty saved view is a designed empty state with a way to change its filter", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, "/tasks/all");
  await page.getByRole("treeitem", { name: /^Waiting on me/ }).click();
  const empty = page.getByTestId("filtered-empty");
  await expect(empty).toContainText("Nothing in “Waiting on me”", { timeout: TIMEOUTS.navigation });
  await expect(empty).toHaveAttribute("data-empty-kind", "clear");
  await expect(empty.locator("[data-empty-size]").or(empty)).toBeVisible();
  await empty.getByRole("button", { name: "Change filter" }).click();
  await expect(page.getByRole("menu", { name: "Filter tasks" })).toBeVisible();
});

test.describe("the phone schedule", () => {
  test.use(PHONE);
  test("tasks at the same time keep readable titles in the phone's schedule list", async ({ page }) => {
    const morning = new Date();
    morning.setHours(9, 0, 0, 0);
    await page.clock.setFixedTime(morning);
    await openPhone(page, "/tasks/today");
    const list = await createList(page, "E2E-QA Busy");
    const titles = ["E2E-QA Roast the beans", "E2E-QA Archive the cache", "E2E-QA Close the quarter"];
    for (const title of titles) await createTask(page, { list, title, dueDate: isoDay(0), dueTime: 600, durationMinutes: 60 });
    await page.goto("/tasks/today");
    // The phone has no hour grid (side-by-side lanes were too narrow at 390 px): the next two have rows, the third is behind "1 more later".
    const rows = page.getByTestId("schedule-row").filter({ hasText: "E2E-QA" });
    await expect(rows).toHaveCount(2, { timeout: TIMEOUTS.login });
    await page.getByRole("region", { name: "Schedule" }).getByRole("button", { name: "1 more later" }).click();
    await expect(rows).toHaveCount(3);
    const readable = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="schedule-row"]')]
        .filter((block) => (block.textContent ?? "").includes("E2E-QA"))
        .map((block) => {
          const title = [...block.querySelectorAll("span")].find((span) => (span.textContent ?? "").includes("E2E-QA"));
          return title ? { text: title.textContent, cut: title.scrollWidth > title.clientWidth + 1 || title.scrollHeight > title.clientHeight + 1 } : null;
        }),
    );
    expect(readable.length).toBe(3);
    for (const block of readable) expect(block?.cut, block?.text ?? "").toBe(false);
    if (process.env.R5_SHOT) await page.screenshot({ path: process.env.R5_SHOT });
  });
});

test("Upcoming's heading follows the day after ]", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, "/tasks/upcoming");
  const heading = page.getByTestId("week-strip").locator("p").first();
  const today = new Date();
  await expect(heading).toHaveText(today.toLocaleDateString("en-GB", { weekday: "long" }));
  await page.keyboard.press("]");
  const tomorrow = new Date(today.getTime() + 86_400_000);
  await expect(heading).toHaveText(tomorrow.toLocaleDateString("en-GB", { weekday: "long" }));
  await expect(page.getByTestId("week-strip").locator("p").nth(1)).toHaveText(tomorrow.toLocaleDateString("en-GB", { day: "numeric", month: "long" }));
});

test("the Filter menu fades its lower edge and ends clear of it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await openApp(page, "/tasks/all");
  const list = await createList(page, "E2E-QA Tags");
  const many = Array.from({ length: 14 }, (_, i) => `r5tag${i}`).join(", ");
  await createTask(page, { list, title: "E2E-QA tagged", tag: many });
  await page.goto("/tasks/all");
  await page.getByRole("button", { name: /^Filter/ }).click();
  const scroller = page.getByTestId("filter-scroll");
  await expect(scroller).toBeVisible();
  expect(await scroller.evaluate((el) => getComputedStyle(el).maskImage)).toContain("gradient");
  const end = await scroller.evaluate(async (el) => {
    el.scrollTop = el.scrollHeight;
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    const all = el.querySelectorAll("button, [role^='menuitem']");
    const last = all[all.length - 1];
    const box = el.getBoundingClientRect();
    return { clear: last ? box.bottom - last.getBoundingClientRect().bottom : -1 };
  });
  expect(end.clear).toBeGreaterThanOrEqual(18);
});

test.describe("phone sheet", () => {
  test.use(PHONE);
  test("a task opened by touch does not open on a focus ring; a task link opens the sheet over its list and a reload keeps it", async ({ page }) => {
    await openPhone(page);
    const list = await createList(page, "E2E-QA Sheet");
    const id = await createTask(page, { list, title: "E2E-QA Sheet task" });
    await page.goto(`/i/${list}`);
    await synced(page);
    await page.getByRole("button", { name: "E2E-QA Sheet task" }).tap();
    await expect(page.getByLabel("Task title")).toBeVisible({ timeout: TIMEOUTS.navigation });
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).not.toBe("Close");
    // The task's own link.
    await page.goto(`/i/${id}`);
    await expect(page.getByLabel("Task title")).toHaveValue("E2E-QA Sheet task", { timeout: TIMEOUTS.navigation });
    expect(page.url()).toContain(`/i/${list}`);
    expect(page.url()).toContain(`task=${id}`);
    await page.reload();
    await expect(page.getByLabel("Task title")).toHaveValue("E2E-QA Sheet task", { timeout: TIMEOUTS.navigation });
  });
});

test.describe("one task, not two", () => {
  test("a create whose answer was lost is retried and the server still holds one copy", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/inbox");
    let lost = 0;
    await page.route(/\/api\/collections\/tasks\/records$/, async (route) => {
      if (route.request().method() === "POST" && lost === 0) {
        lost += 1;
        // The server gets the create and answers; the answer never reaches the app.
        await route.fetch();
        await route.abort("failed");
        return;
      }
      await route.continue();
    });
    await page.getByPlaceholder(/add a task/i).first().fill("E2E-QA Tinned tomatoes");
    await page.keyboard.press("Enter");
    await expect.poll(() => lost, { timeout: 15_000 }).toBe(1);
    // The app retries after 5 s: give it time, then count.
    await page.waitForTimeout(9000);
    await expect.poll(async () => (await tasksNamed(page, "E2E-QA Tinned tomatoes")).length, { timeout: 20_000 }).toBe(1);
    await page.waitForTimeout(2000);
    expect((await tasksNamed(page, "E2E-QA Tinned tomatoes")).length).toBe(1);
  });

  test("Enter twice in a row on a slow device adds one task", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/inbox");
    await slowDown(page, 6);
    await page.getByPlaceholder(/add a task/i).first().fill("E2E-QA Double enter");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await synced(page);
    await page.waitForTimeout(1500);
    expect((await tasksNamed(page, "E2E-QA Double enter")).length).toBe(1);
  });
});

test.describe("phone list end", () => {
  test.use(PHONE);
  test("no hairline floats under the last rows above the tab bar", async ({ page }) => {
    await openPhone(page);
    const list = await createList(page, "E2E-QA End");
    for (let i = 0; i < 14; i++) await createTask(page, { list, title: `E2E-QA end ${i}` });
    await page.goto(`/i/${list}`);
    await expect(page.getByText("E2E-QA end 3")).toBeVisible({ timeout: TIMEOUTS.login });
    await page.evaluate(() => {
      for (const el of document.querySelectorAll("#main *")) if (el.scrollHeight > el.clientHeight + 50) el.scrollTop = el.scrollHeight;
    });
    await page.waitForTimeout(400);
    const edge = await page.getByTestId("scroll-edge").evaluate((el) => getComputedStyle(el).borderBottomWidth);
    expect(edge).toBe("0px");
  });
});
