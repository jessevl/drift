/**
 * @file tasks-contrast-and-focus.spec.ts
 * @description End-to-end tests of Tasks as the steps a person takes: every small text of Tasks reads at 4.5:1 or more as it is seen (colours composited through translucent fills and opacity onto what is behind them), in light and dark, on the desktop and the phone; switching from the Inbox to Today, Upcoming or All tasks on a slow machine draws the view's header and frame in the first frame, before its rows.
 *
 * Each test makes its own "E2E-CF ..." lists and tasks and removes them when it is done.
 */
import { devices, expect, test, type Page } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import { demoAndSam } from "./two-people";
import { cleanUp, createList, createTask, isoDay, openApp, synced, tasksNamed } from "./tasks-helpers";

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: devices["Pixel 7"].userAgent };

test.afterEach(async ({ page }) => {
  if (page.url().startsWith("http")) await cleanUp(page, "E2E-CF ");
});

/** The phone has no sidebar for openApp to wait on: open a Tasks route and wait for the session and the sync. */
async function openPhone(page: Page, path = "/tasks/inbox"): Promise<void> {
  await page.goto(path);
  await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
  await synced(page);
}

interface LowText {
  text: string;
  size: string;
  ratio: number;
  fg: string;
  bg: string;
}

/**
 * The texts under `root` (visible, up to 60 characters) whose contrast is under `min` as a person sees them: the text colour and every
 * background behind it are composited from the page up, through translucent fills (`color(srgb 1 1 1 / 0.74)` is a white at 74 %,
 * not a black) and each ancestor's opacity. A text whose own opacity makes it invisible is skipped.
 */
async function lowContrast(page: Page, root: string, min = 4.5): Promise<LowText[]> {
  return page.evaluate(
    ([rootSel, min]) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return [];
      type RGBA = [number, number, number, number];
      // The canvas reads any CSS colour (rgb, color(srgb ...), oklch, color-mix) as 8-bit sRGB with alpha.
      const parse = (css: string): RGBA => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = "#000";
        ctx.fillStyle = css;
        ctx.fillRect(0, 0, 1, 1);
        const d = ctx.getImageData(0, 0, 1, 1).data;
        return [d[0] ?? 0, d[1] ?? 0, d[2] ?? 0, (d[3] ?? 0) / 255];
      };
      const over = (top: RGBA, under: RGBA): RGBA => [top[0] * top[3] + under[0] * (1 - top[3]), top[1] * top[3] + under[1] * (1 - top[3]), top[2] * top[3] + under[2] * (1 - top[3]), 1];
      const fade = (under: RGBA, inner: RGBA, opacity: number): RGBA => [inner[0] * opacity + under[0] * (1 - opacity), inner[1] * opacity + under[1] * (1 - opacity), inner[2] * opacity + under[2] * (1 - opacity), 1];
      const lum = (c: RGBA): number => {
        const f = (v: number) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
      };
      const out: Array<{ text: string; size: string; ratio: number; fg: string; bg: string }> = [];
      const base = parse(getComputedStyle(document.documentElement).backgroundColor);
      const start: RGBA = base[3] > 0 ? [base[0], base[1], base[2], 1] : [255, 255, 255, 1];
      const walker = document.createTreeWalker(document.querySelector(rootSel) ?? document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent?.trim() ?? "";
        const el = node.parentElement;
        if (!text || text.length > 60 || !el) continue;
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height || box.bottom < 0 || box.top > innerHeight || getComputedStyle(el).visibility !== "visible") continue;
        const chain: Element[] = [];
        for (let x: Element | null = el; x; x = x.parentElement) chain.unshift(x);
        let shown = 1;
        for (const x of chain) shown *= parseFloat(getComputedStyle(x).opacity);
        if (shown < 0.05) continue;
        // Paints chain[i..] over `under` and fades the result by chain[i]'s opacity (a group opacity); the text is painted last.
        const paint = (i: number, under: RGBA, withText: boolean): RGBA => {
          const style = getComputedStyle(chain[i] as Element);
          let inner = over(parse(style.backgroundColor), under);
          if (i < chain.length - 1) inner = paint(i + 1, inner, withText);
          else if (withText) inner = over(parse(style.color), inner);
          return fade(under, inner, parseFloat(style.opacity));
        };
        const bg = paint(0, start, false);
        const fg = paint(0, start, true);
        const a = lum(fg);
        const b = lum(bg);
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (ratio < min) out.push({ text, size: getComputedStyle(el).fontSize, ratio: Math.round(ratio * 100) / 100, fg: fg.slice(0, 3).map(Math.round).join(","), bg: bg.slice(0, 3).map(Math.round).join(",") });
      }
      return out;
    },
    [root, min] as const,
  );
}

test.describe("small text contrast as seen", () => {
  for (const scheme of ["light", "dark"] as const) {
    test(`${scheme}: Today, Upcoming, All tasks, a list and an open task with its Saved read at 4.5:1 or more`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: 1440, height: 900 });
      await openApp(page, "/tasks/today", { agenda: true });
      const list = await createList(page, "E2E-CF Contrast");
      await createTask(page, { list, title: "E2E-CF anytime", dueDate: isoDay(0) });
      await createTask(page, { list, title: "E2E-CF timed", dueDate: isoDay(0), dueTime: 10 * 60, durationMinutes: 30 });
      await createTask(page, { list, title: "E2E-CF later", dueDate: isoDay(2) });
      const found: Record<string, LowText[]> = {};
      for (const path of ["/tasks/today", "/tasks/upcoming", "/tasks/all", `/i/${list}`]) {
        await page.goto(path);
        await expect(page.getByText("E2E-CF later").or(page.getByText("E2E-CF anytime")).first()).toBeVisible({ timeout: TIMEOUTS.navigation });
        found[path] = await lowContrast(page, "main");
      }
      // The open task: change its title so the panel's quiet "Saved" shows, and read the panel as it is then.
      await page.getByTestId("task-row").filter({ hasText: "E2E-CF later" }).locator("[data-task-open]").click();
      const title = page.getByLabel("Task title");
      await title.fill("E2E-CF later, renamed");
      await title.press("Tab");
      const saved = page.locator("aside").getByText("Saved", { exact: true });
      await expect(saved).toBeVisible({ timeout: TIMEOUTS.navigation });
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => a))));
      found.panel = await lowContrast(page, "aside");
      expect(found).toEqual({ "/tasks/today": [], "/tasks/upcoming": [], "/tasks/all": [], [`/i/${list}`]: [], panel: [] });
    });
  }
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`phone, ${colorScheme}`, () => {
    test.use({ ...PHONE, colorScheme });
    test("Today, Upcoming and a list read at 4.5:1 or more", async ({ page }) => {
      test.setTimeout(90_000);
      await openPhone(page, "/tasks/today");
      const list = await createList(page, "E2E-CF Phone contrast");
      await createTask(page, { list, title: "E2E-CF phone anytime", dueDate: isoDay(0) });
      await createTask(page, { list, title: "E2E-CF phone later", dueDate: isoDay(2) });
      const found: Record<string, LowText[]> = {};
      for (const path of ["/tasks/today", "/tasks/upcoming", `/i/${list}`]) {
        await page.goto(path);
        await expect(page.getByText("E2E-CF phone later").or(page.getByText("E2E-CF phone anytime")).first()).toBeVisible({ timeout: TIMEOUTS.navigation });
        found[path] = await lowContrast(page, "main");
      }
      expect(found).toEqual({ "/tasks/today": [], "/tasks/upcoming": [], [`/i/${list}`]: [] });
    });
  });
}

/** What the page shows in each animation frame after the press: when the view's heading is there, and whether its rows are. */
interface FrameLog {
  frames: Array<{ at: number; heading: boolean; rows: number }>;
}

test.describe("the view's frame comes first on a slow machine", () => {
  for (const [name, path, heading] of [
    ["Today", "/tasks/today", "Today"],
    ["Upcoming", "/tasks/upcoming", "Upcoming"],
    ["All tasks", "/tasks/all", "All tasks"],
  ] as const) {
    test(`Inbox, click ${name} at 4x CPU: the first frame has the heading and the frame, the rows follow`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      await openApp(page, "/tasks/inbox", { agenda: true });
      const list = await createList(page, "E2E-CF Slow");
      // A full day and week: forty tasks today (twelve at a time of day) and forty over the next days.
      for (let i = 0; i < 80; i++) {
        const today = i < 40;
        await createTask(page, { list, title: `E2E-CF slow ${i}`, dueDate: isoDay(today ? 0 : 1 + (i % 6)), ...(today && i < 12 ? { dueTime: (8 + i) * 60, durationMinutes: 30 } : {}) });
      }
      await page.goto("/tasks/inbox");
      await expect(page.locator(`a[href="${path}"]`).first()).toBeVisible({ timeout: TIMEOUTS.navigation });
      await synced(page);
      const rows = page.locator("[data-testid=task-row],[data-testid=agenda-block],[data-testid=anytime-row]");
      // Once there and back first, as a person does during a day: the view's code is on the device.
      await page.locator(`a[href="${path}"]`).first().click();
      await expect(rows.first()).toBeVisible({ timeout: TIMEOUTS.navigation });
      const cdp = await page.context().newCDPSession(page);
      const report: string[] = [];
      for (let run = 0; run < 2; run++) {
        await page.locator('a[href="/tasks/inbox"]').first().click();
        await expect(page).toHaveURL(/\/tasks\/inbox$/);
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 300))));
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
        await page.evaluate(
          ([path, heading]) => {
            const w = window as unknown as { __frames?: Promise<FrameLog> };
            w.__frames = new Promise((resolve) => {
              document.addEventListener(
                "pointerdown",
                () => {
                  const t0 = performance.now();
                  const frames: FrameLog["frames"] = [];
                  const tick = () => {
                    const here = location.pathname === path;
                    const h1 = [...document.querySelectorAll("main h1")].some((h) => h.textContent?.trim().startsWith(heading));
                    const count = document.querySelectorAll("[data-testid=task-row],[data-testid=agenda-block],[data-testid=anytime-row]").length;
                    frames.push({ at: Math.round(performance.now() - t0), heading: here && h1, rows: here && h1 ? count : 0 });
                    if ((here && h1 && count > 0) || performance.now() - t0 > 5000) resolve({ frames });
                    else requestAnimationFrame(tick);
                  };
                  requestAnimationFrame(tick);
                },
                { capture: true, once: true },
              );
            });
          },
          [path, heading] as const,
        );
        await page.locator(`a[href="${path}"]`).first().click();
        const log = await page.evaluate(() => (window as unknown as { __frames: Promise<FrameLog> }).__frames);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
        const first = log.frames.find((f) => f.heading);
        const full = log.frames.find((f) => f.rows > 0);
        report.push(`heading at ${first?.at} ms with ${first?.rows} rows, rows at ${full?.at} ms`);
        expect(first, "the heading is drawn").toBeDefined();
        expect(full, "the rows are drawn").toBeDefined();
        // The frame that first shows the view shows its heading and frame without waiting for the rows.
        expect(first?.rows, report.join("; ")).toBe(0);
      }
      console.log(`${name}: ${report.join("; ")}`);
    });
  }
});

test.describe("J and K move the real focus", () => {
  test("J and K focus the row's title button (screen readers name it); Enter opens, Escape comes back, Space and X complete, keys still type in fields", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "/tasks/all");
    const list = await createList(page, "E2E-CF Keys");
    for (const title of ["E2E-CF key a", "E2E-CF key b", "E2E-CF key c"]) await createTask(page, { list, title });
    await page.goto(`/i/${list}`);
    const row = (title: string) => page.getByTestId("task-row").filter({ hasText: title });
    await expect(row("E2E-CF key c")).toBeVisible({ timeout: TIMEOUTS.navigation });
    await page.locator("body").click({ position: { x: 700, y: 10 } });
    await page.keyboard.press("j");
    // The focus is on the row's title button: a real element a screen reader announces by the task's title.
    await expect(row("E2E-CF key a").locator("[data-task-open]")).toBeFocused();
    expect(await page.evaluate(() => document.activeElement?.closest("[data-task-id]")?.textContent ?? "")).toContain("E2E-CF key a");
    await page.keyboard.press("j");
    await expect(row("E2E-CF key b").locator("[data-task-open]")).toBeFocused();
    await page.keyboard.press("k");
    await expect(row("E2E-CF key a").locator("[data-task-open]")).toBeFocused();
    await expect(row("E2E-CF key a")).toHaveAttribute("data-key-focus", "true");
    // Enter opens the task; Escape closes it and the focus is back on its row.
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Task title")).toHaveValue("E2E-CF key a");
    await page.keyboard.press("Escape");
    await expect(row("E2E-CF key a").locator("[data-task-open]")).toBeFocused();
    await expect(page.getByLabel("Task title")).toHaveCount(0);
    // Space on the focused row completes it (it does not open it); the row lingers with the keyboard on it, then the focus goes on to the row that took its place.
    await page.keyboard.press("j");
    await expect(row("E2E-CF key b").locator("[data-task-open]")).toBeFocused();
    await page.keyboard.press(" ");
    await expect.poll(async () => (await tasksNamed(page, "E2E-CF key b"))[0]?.completed, { timeout: 10_000 }).toBe(true);
    await expect(page.getByLabel("Task title")).toHaveCount(0);
    await expect(row("E2E-CF key c").locator("[data-task-open]")).toBeFocused();
    await page.keyboard.press("x");
    await expect.poll(async () => (await tasksNamed(page, "E2E-CF key c"))[0]?.completed, { timeout: 10_000 }).toBe(true);
    // N goes to quick add, and J and K are letters there.
    await page.keyboard.press("n");
    const add = page.getByRole("combobox", { name: "Add a task" });
    await expect(add).toBeFocused();
    await page.keyboard.type("jk");
    await expect(add).toHaveValue("jk");
  });
});

test.describe("what Sam did, live", () => {
  test("on the phone, Sam ticks two items of the list: 'Sam completed N today' follows each tick as it arrives, without a reload", async ({ browser }) => {
    test.setTimeout(90_000);
    const people = await demoAndSam(browser);
    try {
      const page = people.demo;
      const list = await createList(page, "E2E-CF Groceries");
      const milk = await createTask(page, { list, title: "E2E-CF milk" });
      const eggs = await createTask(page, { list, title: "E2E-CF eggs" });
      await createTask(page, { list, title: "E2E-CF bread" });
      await page.goto(`/i/${list}`);
      await expect(page.getByTestId("task-row").filter({ hasText: "E2E-CF bread" })).toBeVisible({ timeout: TIMEOUTS.login });
      await synced(page);
      for (const [id, title, count] of [[milk, "E2E-CF milk", 1], [eggs, "E2E-CF eggs", 2]] as const) {
        // When the tick arrives the row leaves the list; the line says it within a tenth of a second.
        await page.evaluate((title) => {
          const w = window as unknown as { __lag?: Promise<number> };
          w.__lag = new Promise((resolve) => {
            let gone = 0;
            const check = () => {
              const rows = [...document.querySelectorAll("[data-testid=task-row]")].some((row) => row.textContent?.includes(title));
              if (!rows && gone === 0) gone = performance.now();
              const line = document.querySelector("[data-testid=list-activity-line]")?.textContent ?? "";
              if (gone > 0 && line.includes(`Sam completed ${title.endsWith("milk") ? 1 : 2} today`)) resolve(performance.now() - gone);
              else requestAnimationFrame(check);
            };
            requestAnimationFrame(check);
          });
        }, title);
        await people.complete(id);
        await expect(page.getByTestId("list-activity-line")).toHaveText(`Sam completed ${count} today`, { timeout: TIMEOUTS.navigation });
        const lag = await page.evaluate(() => (window as unknown as { __lag: Promise<number> }).__lag);
        console.log(`${title}: the line followed ${Math.round(lag)} ms after the row left`);
        expect(lag).toBeLessThanOrEqual(150);
      }
    } finally {
      await people.stop();
    }
  });
});

test.describe("phone group header targets", () => {
  test.use(PHONE);
  test("in a list with sections, Collapse and Add task to are 44 px boxes, and a tap anywhere in them hits them", async ({ page }) => {
    await openPhone(page, "/tasks/inbox");
    const list = await createList(page, "E2E-CF Garden", { sections: [{ id: "bulbs8", name: "Bulbs", order: 0 }], viewSettings: {} });
    await createTask(page, { list, title: "E2E-CF plant tulips", sectionId: "bulbs8" });
    await page.goto(`/i/${list}`);
    await expect(page.getByTestId("task-row").filter({ hasText: "E2E-CF plant tulips" })).toBeVisible({ timeout: TIMEOUTS.navigation });
    for (const name of ["Collapse Bulbs", "Add task to Bulbs"]) {
      const button = page.getByRole("button", { name, exact: true });
      const box = await button.boundingBox();
      expect(box, name).not.toBeNull();
      if (!box) continue;
      expect([Math.round(box.width), Math.round(box.height)], name).toEqual([44, 44]);
      // Each corner of the box (2 px in) and its middle reach the button.
      const points = [[2, 2], [box.width - 2, 2], [2, box.height - 2], [box.width - 2, box.height - 2], [box.width / 2, box.height / 2]];
      const hits = await page.evaluate(
        ([x, y, points, name]) => points.map(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.closest("button")?.getAttribute("aria-label") === name),
        [box.x, box.y, points, name] as const,
      );
      expect(hits, name).toEqual([true, true, true, true, true]);
    }
    // The header keeps its place in the list: the box grew, not the row.
    const header = page.getByRole("heading", { name: "Bulbs" });
    const row = page.getByTestId("task-row").filter({ hasText: "E2E-CF plant tulips" });
    const gap = ((await row.boundingBox())?.y ?? 0) - ((await header.boundingBox())?.y ?? 0);
    expect(gap).toBeLessThan(48);
  });
});

test.describe("phone Today starts with the day's tasks", () => {
  test.use(PHONE);
  test("the first task is in the top third, with an overdue task too; Filter works from the header's More menu and Find from the quick-add row", async ({ page }) => {
    await openPhone(page, "/tasks/today");
    const list = await createList(page, "E2E-CF Phone day");
    await createTask(page, { list, title: "E2E-CF phone first", dueDate: isoDay(0), order: -1000 });
    await createTask(page, { list, title: "E2E-CF phone late", dueDate: isoDay(-2) });
    await page.goto("/tasks/today");
    const first = page.getByTestId("anytime-row").first();
    await expect(page.getByTestId("anytime-row").filter({ hasText: "E2E-CF phone first" })).toBeVisible({ timeout: TIMEOUTS.navigation });
    await expect(page.getByRole("region", { name: "From earlier" })).toBeVisible();
    const top = (await first.boundingBox())?.y ?? 9999;
    console.log(`phone Today: first task at y ${Math.round(top)} of 844`);
    expect(top).toBeLessThanOrEqual(844 / 3);
    // Filter: the phone has no bar, so it is in the header's More menu, and opens the filter menu.
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menu", { name: "More" }).getByRole("menuitemradio", { name: /^Filter/ }).click();
    await expect(page.getByRole("menu", { name: "Filter tasks" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu", { name: "Filter tasks" })).toBeHidden();
    // Find: a 44 px button beside quick add opens the find field over the row; words narrow the day; closing gives quick add back.
    const findButton = page.getByRole("button", { name: "Find a task" });
    const box = await findButton.boundingBox();
    expect([Math.round(box?.width ?? 0), Math.round(box?.height ?? 0)]).toEqual([44, 44]);
    await findButton.click();
    const find = page.getByRole("searchbox", { name: "Find a task" });
    await expect(find).toBeFocused();
    await find.fill("phone first");
    await expect(page.getByTestId("anytime-row")).toHaveCount(1);
    await page.getByRole("button", { name: "Close find" }).click();
    await expect(find).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Add a task" })).toBeVisible();
    await expect.poll(async () => page.getByTestId("anytime-row").count()).toBeGreaterThan(1);
  });
});

