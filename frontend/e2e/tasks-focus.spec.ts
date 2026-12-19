/**
 * @file tasks-focus.spec.ts
 * @description End-to-end tests of the focus screen against the real backend: the Focus button opens the full-screen dark timer on a task, its subtasks tick, "+5 min" lengthens the session, Mark done completes the task and moves to the next one, Esc returns and leaves the timer as a small ring in the docked bar, and End session stops it.
 *
 * Each test makes its own "E2E-F ..." lists and tasks through the record API and removes them when it is done.
 */
import { expect, test } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import {
  cleanUp,
  createList,
  createTask,
  isoDay,
  openApp,
  synced,
  tasksNamed,
} from "./tasks-helpers";

test.describe.configure({ mode: "serial" });

test.afterEach(async ({ page }) => {
  await cleanUp(page, "E2E-F ");
});

test("Focus opens a dark timer on the open task, ticks its subtasks, adds five minutes and marks it done", async ({
  page,
}) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-F Focus list");
  await createTask(page, {
    list,
    title: "E2E-F Call the plumber",
    dueDate: isoDay(0),
    dueTime: 600,
    durationMinutes: 30,
    subtasks: [
      { id: "s1", title: "Find the number", completed: true },
      { id: "s2", title: "Send photos", completed: false },
    ],
  });
  await createTask(page, { list, title: "E2E-F Send deposit", dueDate: isoDay(-2), durationMinutes: 10 });
  await page.reload();
  await synced(page);

  // The task open in the side panel is the one Focus starts on.
  await page
    .getByTestId("agenda-block")
    .filter({ hasText: "E2E-F Call the plumber" })
    .getByRole("button", { name: /E2E-F Call the plumber/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Start focus" }).click();

  const screen = page.getByRole("dialog", { name: "Focus timer" });
  await expect(screen).toBeVisible({ timeout: TIMEOUTS.login });
  await expect(screen.getByTestId("focus-task")).toHaveText("E2E-F Call the plumber");
  await expect(screen.getByRole("timer")).toContainText(/^2[45]:\d\d$/);
  await expect(screen.getByText("of 25 minutes")).toBeVisible();
  await expect(screen.getByRole("toolbar", { name: "Focus session" })).toContainText("Focus · E2E-F Focus list · session 1 of 4");

  await screen.getByRole("button", { name: "+5 min" }).click();
  await expect(screen.getByText("of 30 minutes")).toBeVisible();

  const photos = screen.getByRole("button", { name: "Send photos" });
  await expect(photos).toHaveAttribute("aria-pressed", "false");
  await photos.click();
  await expect(photos).toHaveAttribute("aria-pressed", "true");

  const next = screen.getByRole("region", { name: "Next up" });
  await expect(next).toContainText("E2E-F Send deposit");
  await expect(next).toContainText("Overdue · 10m estimate");

  await screen.getByRole("button", { name: "Pause" }).click();
  await expect(screen.getByRole("button", { name: "Resume" })).toBeVisible();

  await screen.getByRole("button", { name: "Mark done" }).click();
  await expect(screen.getByTestId("focus-task")).toHaveText("E2E-F Send deposit");
  await synced(page);
  // The sync boat can say Synced before the change is queued, so poll the server rather than read it once.
  await expect.poll(async () => (await tasksNamed(page, "E2E-F Call the plumber"))[0]?.completed, { timeout: 10_000 }).toBe(true);
});

test("Esc returns to Tasks and the timer stays in the bar as a small ring; it opens again from there", async ({
  page,
}) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, "E2E-F Esc list");
  await createTask(page, { list, title: "E2E-F Stay focused", dueDate: isoDay(0) });
  await page.reload();
  await synced(page);
  await expect(page.getByTestId("anytime-row").filter({ hasText: "E2E-F Stay focused" })).toBeVisible({ timeout: TIMEOUTS.login });

  await page.getByRole("button", { name: "Start focus" }).click();
  const screen = page.getByRole("dialog", { name: "Focus timer" });
  await expect(screen).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(screen).toHaveCount(0);

  const pill = page.getByRole("button", { name: /^Open the focus timer, \d+:\d\d left$/ });
  await expect(pill).toBeVisible();
  await expect(pill.getByTestId("progress-ring").or(pill.locator("svg"))).toBeVisible();
  await pill.click();
  await expect(screen).toBeVisible();

  // End session stops the timer for good: the bar goes back to the Focus button.
  await screen.getByRole("button", { name: "End session" }).click();
  await expect(screen).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Start focus" })).toBeVisible();
});
