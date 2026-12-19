/**
 * @file tasks-sheet-and-counts.spec.ts
 * @description End-to-end tests of Tasks as the steps a person takes (taps, clicks and keys; waiting only for what is on screen): the phone task sheet is a bottom sheet on every open; Today's counts agree; the end of the phone's Today rests above the tab bar.
 *
 * Each test makes its own "E2E-SC ..." lists and tasks and removes them when it is done.
 */
import { devices, expect, test, type Page } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import { cleanUp, createList, createTask, isoDay, openApp, synced, tasksNamed } from "./tasks-helpers";

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: devices["Pixel 7"].userAgent };

test.afterEach(async ({ page }) => {
  if (page.url().startsWith("http")) await cleanUp(page, "E2E-SC ");
});

/** Waits until a reading stops changing for a few frames (animations and progressive rows done), without a fixed sleep. */
async function settled(page: Page, read: () => Promise<unknown>): Promise<void> {
  let last = "";
  let same = 0;
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await read());
        same = now === last ? same + 1 : 0;
        last = now;
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        return same;
      },
      { timeout: 10_000 },
    )
    .toBeGreaterThanOrEqual(4);
}

test.describe("phone sheet, every open", () => {
  test.use(PHONE);
  test("closing the task sheet and tapping a task again opens the same bottom sheet", async ({ page }) => {
    await page.goto("/tasks/inbox");
    await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
    await synced(page);
    const list = await createList(page, "E2E-SC Household");
    await createTask(page, { list, title: "E2E-SC Bins out" });
    await createTask(page, { list, title: "E2E-SC Dishes" });
    await page.goto(`/i/${list}`);
    await synced(page);
    for (const name of ["E2E-SC Bins out", "E2E-SC Bins out", "E2E-SC Dishes"]) {
      await page.getByRole("button", { name }).tap();
      await expect(page.getByLabel("Task title")).toHaveValue(name, { timeout: TIMEOUTS.navigation });
      await settled(page, () => page.getByTestId("task-detail").boundingBox());
      // A bottom sheet: it reaches the bottom of the screen and no centred "Task" card is open.
      await expect(page.getByRole("dialog", { name: "Task", exact: true })).toHaveCount(0);
      const box = await page.getByTestId("task-detail").boundingBox();
      expect(box).not.toBeNull();
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThan(800);
      await page.getByRole("button", { name: "Close" }).first().tap();
      await expect(page.getByLabel("Task title")).toHaveCount(0);
    }
  });
});

test.describe("undo and toasts", () => {
  test("Tag then Due then Ctrl+Z: the undone toast is gone, the pill stays at the bottom, toasts rise above it", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/inbox");
    const list = await createList(page, "E2E-SC Triage");
    for (const n of ["a", "b", "c", "d"]) await createTask(page, { list, title: `E2E-SC triage ${n}` });
    await page.goto(`/i/${list}`);
    await expect(page.getByTestId("task-row").filter({ hasText: "E2E-SC triage d" })).toBeVisible({ timeout: TIMEOUTS.login });
    await page.keyboard.press("j");
    await page.keyboard.press("Shift+j");
    await page.keyboard.press("Shift+j");
    const pill = page.getByTestId("task-selection-pill");
    await expect(pill).toBeVisible();
    await settled(page, () => pill.boundingBox());
    const rest = (await pill.boundingBox())?.y ?? 0;
    await pill.getByRole("button", { name: "Tag" }).click();
    await page.keyboard.type("review");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await pill.getByRole("button", { name: "Due" }).click();
    await page.getByRole("button", { name: /next week/i }).first().click();
    await expect(page.getByTestId("toast").filter({ hasText: /due/i })).toBeVisible();
    await settled(page, () => pill.boundingBox());
    // Two toasts up: the pill has not moved and no toast covers it.
    expect(Math.abs(((await pill.boundingBox())?.y ?? 0) - rest)).toBeLessThanOrEqual(1);
    const pillBox = await pill.boundingBox();
    for (const toast of await page.getByTestId("toast").all()) {
      const box = await toast.boundingBox();
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual((pillBox?.y ?? 0) + 1);
    }
    await page.keyboard.press("Control+z");
    await expect(page.getByTestId("toast").filter({ hasText: /due/i })).toHaveCount(0);
  });
});

test.describe("quick add #", () => {
  test("#planning offers the tag first (what Enter does), and the toast says the time", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/today");
    await createList(page, "E2E-SC Holiday planning");
    await page.goto("/tasks/today");
    await synced(page);
    const box = page.getByRole("combobox", { name: "Add a task" });
    await box.click();
    await page.keyboard.type("E2E-SC Send deck tomorrow 14:00 #planning");
    const options = page.getByRole("option");
    await expect(options.first()).toContainText(/tag .planning/i);
    await expect(options.first()).toHaveAttribute("aria-selected", "true");
    await expect(options.filter({ hasText: "E2E-SC Holiday planning" })).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("toast").filter({ hasText: /Added to Inbox/ })).toContainText("14:00", { timeout: 10_000 });
    await expect.poll(async () => (await tasksNamed(page, "E2E-SC Send deck"))[0]?.tag, { timeout: 15_000 }).toBe("planning");
  });
});

test.describe("Today counts agree", () => {
  test("the sidebar count is the header's \"to go\" plus the tasks from earlier, and each says what it counts", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/today", { agenda: true });
    const list = await createList(page, "E2E-SC Counts");
    await createTask(page, { list, title: "E2E-SC due now", dueDate: isoDay(0) });
    await createTask(page, { list, title: "E2E-SC slipped", dueDate: isoDay(-2) });
    await page.reload();
    await synced(page);
    // The header counts what is left of today; the overdue tasks have their own "from earlier" row.
    const subline = page.getByTestId("agenda-subline");
    await expect(subline).toContainText(/\d+ to go/, { timeout: TIMEOUTS.login });
    const earlier = page.getByRole("region", { name: "From earlier" });
    await expect(earlier).toContainText(/\d+ from earlier/);
    const left = Number(/(\d+) to go/.exec((await subline.textContent()) ?? "")?.[1] ?? 0);
    const overdue = Number(/(\d+) from earlier/.exec((await earlier.textContent()) ?? "")?.[1] ?? 0);
    // The row shows their sum; its tooltip (and what a screen reader hears) says the two parts: "N due today, M overdue".
    const count = page.getByRole("treeitem", { name: /^Today/ }).locator("[title]").first();
    expect(Number(await count.textContent())).toBe(left + overdue);
    const title = (await count.getAttribute("title")) ?? "";
    expect(title).toBe(`${left} due today, ${overdue} overdue`);
  });
});

test.describe("phone sheet and Tasks home", () => {
  test.use(PHONE);
  test("the sheet's chips, circle and Add subtasks can be hit 44 px tall", async ({ page }) => {
    await page.goto("/tasks/inbox");
    await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
    await synced(page);
    const list = await createList(page, "E2E-SC Touch");
    await createTask(page, { list, title: "E2E-SC Touch task" });
    await page.goto(`/i/${list}`);
    await synced(page);
    await page.getByRole("button", { name: "E2E-SC Touch task" }).tap();
    await expect(page.getByLabel("Task title")).toBeVisible({ timeout: TIMEOUTS.navigation });
    await settled(page, () => page.getByTestId("task-detail").boundingBox());
    // How far above and below the middle of each target still lands on it.
    const reach = await page.evaluate(() => {
      const probe = (el: Element | null | undefined) => {
        if (!el) return -1;
        const box = el.getBoundingClientRect();
        const x = box.left + box.width / 2;
        const mid = box.top + box.height / 2;
        let up = 0;
        while (up < 40 && el.contains(document.elementFromPoint(x, mid - up - 1))) up += 1;
        let down = 0;
        while (down < 40 && el.contains(document.elementFromPoint(x, mid + down + 1))) down += 1;
        return up + down + 1;
      };
      const detail = document.querySelector('[data-testid="task-detail"]');
      const chips = [...document.querySelectorAll('[data-testid="task-add-chips"] button')];
      const subtasks = [...document.querySelectorAll("button")].find((b) => /add subtasks/i.test(b.textContent ?? ""));
      return { chips: chips.map((c) => probe(c)), circle: probe(detail?.querySelector('[role="checkbox"]')), subtasks: probe(subtasks) };
    });
    expect(Math.min(...reach.chips), JSON.stringify(reach)).toBeGreaterThanOrEqual(44);
    expect(reach.circle).toBeGreaterThanOrEqual(44);
    expect(reach.subtasks).toBeGreaterThanOrEqual(44);
  });

  test("Today on a phone has one visible Today heading, not two", async ({ page }) => {
    await page.goto("/tasks/today");
    // The heading is the date (the header already says Today); "Today" is in it for screen readers only.
    await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible({ timeout: TIMEOUTS.login });
    const visible = await page.evaluate(() =>
      [...document.querySelectorAll("h1, h2")].filter((h) => (h.textContent ?? "").trim() === "Today" && h.getBoundingClientRect().width > 2 && h.getBoundingClientRect().height > 2).length,
    );
    expect(visible).toBeLessThanOrEqual(0);
    await expect(page.getByRole("heading", { name: "Today", level: 1 })).toHaveCount(1);
  });
});

test.describe("sections from the Lands-in line", () => {
  const sections = [
    { id: "r6produce", name: "Produce", order: 0 },
    { id: "r6dairy", name: "Dairy", order: 1 },
  ];
  for (const phone of [false, true]) {
    test(`${phone ? "tap" : "click"} the section in "Lands in", pick Dairy: the item lands there and the next one is remembered there`, async ({ page }) => {
      if (phone) await page.setViewportSize({ width: 390, height: 844 });
      else await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/tasks/inbox");
      await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
      await synced(page);
      const list = await createList(page, `E2E-SC Groceries ${phone ? "phone" : "desk"}`, { sections, viewSettings: {} });
      await page.goto(`/i/${list}`);
      await synced(page);
      const box = page.getByRole("combobox", { name: "Add a task" });
      await box.click();
      await page.keyboard.type("E2E-SC eggs");
      const lands = page.getByTestId("quick-add-lands");
      await expect(lands).toContainText("no section · change");
      await page.getByTestId("quick-add-section").click();
      await page.getByRole("menuitemradio", { name: "Dairy" }).click();
      await expect(lands).toContainText("section Dairy");
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await tasksNamed(page, "E2E-SC eggs"))[0]?.sectionId, { timeout: 15_000 }).toBe("r6dairy");
      await page.keyboard.type("E2E-SC yoghurt");
      await expect(lands).toContainText("section Dairy");
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await tasksNamed(page, "E2E-SC yoghurt"))[0]?.sectionId, { timeout: 15_000 }).toBe("r6dairy");
    });
  }
});

test.describe("phone end", () => {
  test.use(PHONE);
  test("scrolled to the end, the last To do row rests above the floating tab bar", async ({ page }) => {
    await page.goto("/tasks/inbox");
    await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
    await synced(page);
    const list = await createList(page, "E2E-SC Late");
    await createTask(page, { list, title: "E2E-SC late one", dueDate: isoDay(0), dueTime: 22 * 60, durationMinutes: 60 });
    for (let i = 1; i <= 14; i++) await createTask(page, { list, title: `E2E-SC to do ${String(i).padStart(2, "0")}`, dueDate: isoDay(0) });
    // Every row in place (the phone folds the list after five rows until "Show N more" is used today), so the page is long.
    await page.evaluate((day) => localStorage.setItem("drift-anytime-open", day), isoDay(0));
    await page.goto("/tasks/today");
    await expect(page.getByTestId("schedule-row").filter({ hasText: "E2E-SC late one" })).toBeVisible({ timeout: TIMEOUTS.login });
    await expect(page.getByTestId("anytime-row").filter({ hasText: "E2E-SC to do 14" })).toBeAttached();
    await page.evaluate(() => {
      for (const el of document.querySelectorAll("*")) if (el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight;
    });
    await settled(page, () => page.evaluate(() => Math.max(...[...document.querySelectorAll("*")].map((el) => el.scrollTop))));
    const gap = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('[data-testid="anytime-row"]')];
      const last = Math.max(...rows.map((b) => b.getBoundingClientRect().bottom));
      const grid = document.querySelector('[data-testid="anytime-drop"]')?.getBoundingClientRect().bottom ?? last;
      const bars = [...document.querySelectorAll("nav, [role=navigation], [role=tablist]")].map((n) => n.getBoundingClientRect()).filter((r) => r.top > 600 && r.height > 30);
      const barTop = Math.min(...bars.map((r) => r.top), 844);
      return { clear: barTop - Math.max(last, grid), barTop, last, grid };
    });
    expect(gap.clear, JSON.stringify(gap)).toBeGreaterThanOrEqual(8);
  });
});

test.describe("route changes", () => {
  test("Upcoming loads without the content moving, and a long All tasks list fills in completely", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/today", { agenda: true });
    const list = await createList(page, "E2E-SC Many");
    for (let i = 0; i < 60; i++) await createTask(page, { list, title: `E2E-SC many ${i}`, dueDate: isoDay((i % 20) - 3) });
    await page.addInitScript(() => {
      const w = window as unknown as { __cls: number };
      w.__cls = 0;
      new PerformanceObserver((l) => {
        for (const e of l.getEntries() as unknown as Array<{ hadRecentInput: boolean; value: number; sources?: Array<{ node: Node | null; currentRect: DOMRect }> }>) {
          // The sidebar's own footer is the shell's (it settles on its own); the stage is what Tasks owns.
          // Everything in the stage counts, the list too (not the docked bar or the sidebar: they are the shell's).
          const inStage = (e.sources ?? []).some((s) => s.currentRect.y > 80 && (s.node as Element | null)?.closest?.("main"));
          if (!e.hadRecentInput && inStage) w.__cls += e.value;
        }
      }).observe({ type: "layout-shift", buffered: true });
    });
    // A slow answer from the server: the page must not show "Nothing coming up" meanwhile, or move when the tasks arrive.
    await page.route(/\/api\/collections\/tasks\/records\?/, async (route) => {
      if (route.request().method() === "GET") await new Promise((resolve) => setTimeout(resolve, 900));
      await route.continue();
    });
    await page.goto("/tasks/upcoming");
    await expect(page.getByTestId("task-row").first()).toBeVisible({ timeout: TIMEOUTS.login });
    await settled(page, () => page.getByTestId("task-row").count());
    expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThanOrEqual(0.005);
    await page.getByRole("treeitem", { name: /^All tasks/ }).click();
    await expect.poll(() => page.getByTestId("task-row").filter({ hasText: "E2E-SC many" }).count(), { timeout: 10_000 }).toBe(60);
  });
});
