/**
 * @file tasks-visual.spec.ts
 * @description The axe scan and visual snapshots of Today as an agenda with the side panel open, in light and dark mode at 1440×900, plus Upcoming, the board mode of a task list and the focus screen.
 *
 * Runs as the `visual` project, after the other tests. It makes its own "E2E-Z ..." lists and tasks and removes them afterwards. Text that changes from day to day (due dates, the group date, the date in the header) is hidden by e2e/dates-hidden.css.
 */
import AxeBuilder from "@axe-core/playwright";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import {
  cleanUp,
  createList,
  createTask,
  isoDay,
  openApp,
  synced,
} from "./tasks-helpers";

test.describe.configure({ mode: "serial" });

const DATES_HIDDEN = fileURLToPath(
  new URL("./dates-hidden.css", import.meta.url),
);

/** The "Due this week" view's count in the pane: the seed's due days are relative to today, so how many fall in this
 * week depends on the weekday the suite runs on (5 on a Sunday, 8 on a Wednesday). */
const weekCount = (page: Page) => page.getByRole("treeitem", { name: /^Due this week/ }).locator(".tabular-nums");

async function seed(page: Page): Promise<void> {
  // Today opens as the agenda; the timed tasks sit on the hour gutter and the rest under Anytime.
  await openApp(page, "/tasks/today", { agenda: true });
  const reno = await createList(page, "E2E-Z Renovation plan", {
    sections: [
      { id: "todo", name: "To do", order: 0 },
      { id: "doing", name: "Doing", order: 1 },
    ],
    viewSettings: {},
  });
  const habits = await createList(page, "E2E-Z Daily habits");
  await createTask(page, {
    list: reno,
    title: "E2E-Z Send deposit to kitchen contractor",
    dueDate: isoDay(-2),
    priority: "Medium",
  });
  await createTask(page, {
    list: reno,
    title: "E2E-Z Call plumber about the leak under the sink",
    description: "Ask for a slot before the cabinets go in on the 20th.",
    dueDate: isoDay(0),
    dueTime: 600,
    durationMinutes: 30,
    priority: "High",
    tag: "renovation",
    sectionId: "todo",
    subtasks: [
      { id: "s1", title: "Find plumber number", completed: true },
      { id: "s2", title: "Send photos of the leak", completed: false },
      { id: "s3", title: "Book a time slot", completed: false },
    ],
  });
  await createTask(page, {
    list: habits,
    title: "E2E-Z Morning walk",
    dueDate: isoDay(0),
    recurrence: {
      type: "daily",
      interval: 1,
      endType: "never",
      anchorDate: isoDay(0),
    },
  });
  await createTask(page, {
    list: habits,
    title: "E2E-Z Buy wood filler and sandpaper",
    dueDate: isoDay(0),
    dueTime: 510,
    durationMinutes: 45,
    priority: "Low",
  });
  await page.reload();
  await expect(
    page.getByTestId("anytime-row").filter({ hasText: "E2E-Z Morning walk" }),
  ).toBeVisible({ timeout: TIMEOUTS.login });
  await synced(page);
}

for (const theme of ["light", "dark"] as const) {
  test.describe(`Tasks in ${theme} mode`, () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem(
          "drift-settings",
          JSON.stringify({
            state: { theme: value, sidebar: { recentItemsCount: 5 } },
            version: 1,
          }),
        );
        localStorage.setItem(
          "drift-navigation",
          JSON.stringify({
            state: { sidePanelOpen: false },
            version: 1,
          }),
        );
      }, theme);
    });

    test.afterEach(async ({ page }) => {
      await cleanUp(page, "E2E-Z ");
    });

    test("Today with the side panel open has no serious accessibility problems", async ({
      page,
    }) => {
      await seed(page);
      await page
        .getByTestId("agenda-block")
        .filter({ hasText: "E2E-Z Call plumber" })
        .getByRole("button", { name: /E2E-Z Call plumber/ })
        .first()
        .click();
      await expect(page.getByTestId("task-detail")).toBeVisible();
      const results = await new AxeBuilder({ page }).analyze();
      const serious = results.violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical",
      );
      expect(
        serious.map(
          (v) =>
            `${v.id}: ${v.help} (${v.nodes.map((n) => `${n.target.join(" ")} ${n.any[0]?.message ?? ""}`).join("; ")})`,
        ),
      ).toEqual([]);
    });

    test("Today with the side panel open matches its snapshot", { tag: '@visual' }, async ({
      page,
    }) => {
      // Today opens scrolled to the current hour and runs its timeline on to it in the evening, so the picture would
      // depend on when the suite runs: the browser's clock stands at 09:30 today (the tasks' days are still real days).
      const morning = new Date();
      morning.setHours(9, 30, 0, 0);
      await page.clock.setFixedTime(morning);
      await seed(page);
      await page
        .getByTestId("agenda-block")
        .filter({ hasText: "E2E-Z Call plumber" })
        .getByRole("button", { name: /E2E-Z Call plumber/ })
        .first()
        .click();
      await expect(page.getByTestId("task-detail")).toBeVisible();
      await expect(
        // The panel shows a "Loading…" status for a moment next to the save state: pick the save state.
        page.getByTestId("task-detail").getByRole("status").filter({ hasText: /Saved|Saving/ }),
      ).toContainText("Saved");
      // The panel's own loading placeholder must be gone, or the first attempt photographs it.
      await expect(page.getByTestId("task-detail").getByText("Loading…")).toHaveCount(0);
      await page.mouse.move(700, 700);
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`tasks-today-panel-${theme}.png`, {
        mask: [page.getByTestId('smart-count'), page.getByLabel("Status"), weekCount(page)],
        stylePath: DATES_HIDDEN,
        maxDiffPixels: 200,
        animations: "disabled",
      });
    });

    if (theme === "light") {
      test("Upcoming with the week strip matches its snapshot", { tag: '@visual' }, async ({
        page,
      }) => {
        await seed(page);
        await createTask(page, {
          list: await createList(page, "E2E-Z Upcoming list"),
          title: "E2E-Z Book the electrician",
          dueDate: isoDay(1),
        });
        await page.reload();
        await synced(page);
        await page.getByRole("treeitem", { name: /^Upcoming/ }).click();
        await expect(page.getByTestId("week-strip")).toBeVisible();
        await expect(page.getByText("E2E-Z Book the electrician")).toBeVisible();
        // The list may still be scrolling to the day the strip follows: put it at the top so both runs photograph the same thing.
        await page.waitForTimeout(500);
        await page.evaluate(() => document.querySelectorAll("*").forEach((el) => { if (el.scrollTop > 0) el.scrollTop = 0; }));
        await page.mouse.move(700, 700);
        await page.evaluate(() => document.fonts.ready);
        await expect(page).toHaveScreenshot(`tasks-upcoming-${theme}.png`, {
          mask: [page.getByTestId("smart-count"), page.getByLabel("Status"), weekCount(page)],
          stylePath: DATES_HIDDEN,
          maxDiffPixels: 200,
          animations: "disabled",
        });
      });
    }

    if (theme === "light") {
      test("a list as a board matches its snapshot", { tag: '@visual' }, async ({ page }) => {
        await seed(page);
        await page
          .getByRole("treeitem", { name: /^E2E-Z Renovation plan/ })
          .click();
        // Wait for the list to replace Today before switching its mode, or Today's view changes instead of the list's.
        await expect(page.getByRole("region", { name: "To do" })).toBeVisible();
        await page
          .locator("[data-docked-bar]")
          .getByRole("button", { name: "Board", exact: true })
          .click();
        // The board is laid out when every task card sits inside a column and the columns have stopped moving: the list layout
        // can still be on screen for a frame after the button was pressed.
        await expect
          .poll(() =>
            page.evaluate(() =>
              [...document.querySelectorAll('[data-testid="task-row"]')].every(
                (row) => row.closest("section") !== null,
              ),
            ),
          )
          .toBe(true);
        const column = page.getByRole("region", { name: "To do" });
        let before = await column.boundingBox();
        await expect
          .poll(async () => {
            await page.evaluate(
              () =>
                new Promise((resolve) =>
                  requestAnimationFrame(() => requestAnimationFrame(resolve)),
                ),
            );
            const now = await column.boundingBox();
            const same = JSON.stringify(now) === JSON.stringify(before);
            before = now;
            return same;
          })
          .toBe(true);
        await page.mouse.move(700, 700);
        await page.evaluate(() => document.fonts.ready);
        await expect(page).toHaveScreenshot(`tasks-board-${theme}.png`, {
          mask: [page.getByTestId('smart-count'), page.getByLabel("Status"), weekCount(page)],
          stylePath: DATES_HIDDEN,
          maxDiffPixels: 200,
          animations: "disabled",
        });
      });
    }

    test("the focus screen has no serious accessibility problems and matches its snapshot", { tag: theme === "light" ? "@visual" : [] }, async ({
      page,
    }) => {
      await seed(page);
      await page
        .getByTestId("agenda-block")
        .filter({ hasText: "E2E-Z Call plumber" })
        .getByRole("button", { name: /E2E-Z Call plumber/ })
        .first()
        .click();
      await page.getByRole("button", { name: "Start focus" }).click();
      const screen = page.getByRole("dialog", { name: "Focus timer" });
      await expect(screen.getByTestId("focus-task")).toHaveText(/E2E-Z Call plumber/);
      // Paused, so the ring stays where it is; the digits are masked since a second may pass first.
      await screen.getByRole("button", { name: "Pause" }).click();
      await page.mouse.move(700, 850);
      await page.evaluate(() => document.fonts.ready);
      // Only the screen is scanned: the page under it is covered and not part of what a person sees.
      const results = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
      const serious = results.violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical",
      );
      expect(
        serious.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join("; ")})`),
      ).toEqual([]);
      if (theme === "light") await expect(page).toHaveScreenshot(`tasks-focus-${theme}.png`, {
        mask: [screen.getByRole("timer")],
        maxDiffPixels: 200,
        animations: "disabled",
      });
    });
  });
}
