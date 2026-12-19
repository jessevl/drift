/**
 * @file tasks.spec.ts
 * @description End-to-end tests of the tasks against the real backend: the landing views, creating and completing a task, the quick-add line with natural language, a recurring task creating its next instance, moving a task by dragging it onto a list in the pane, opening a task in the side panel, and a trashed task list hiding its tasks until it is restored.
 * Ported from planneer@a73f6b2:frontend/e2e/tasks.spec.ts
 *
 * Each test makes its own "E2E-T ..." lists and tasks through the record API and removes them when it is done.
 */
import { dragHover, dragTo } from "./drag-helpers";
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import {
  cleanUp,
  clearUpcomingDays,
  createList,
  createTask,
  isoDay,
  itemNamed,
  openApp,
  synced,
  tasksNamed,
} from "./tasks-helpers";

test.describe.configure({ mode: "serial" });

test.afterEach(async ({ page }) => {
  await cleanUp(page, "E2E-T ");
});

test("the pane switches between Inbox, Today, Upcoming and All tasks", async ({
  page,
}) => {
  await openApp(page, "/tasks/inbox");
  await expect(
    page.getByRole("main").getByRole("combobox", { name: "Add a task" }),
  ).toBeVisible();
  for (const [name, path] of [
    ["Today", /\/tasks\/today/],
    ["Upcoming", /\/tasks\/upcoming/],
    ["All tasks", /\/tasks\/all/],
    ["Inbox", /\/tasks\/inbox/],
  ] as const) {
    await page.getByRole("treeitem", { name: new RegExp(`^${name}`) }).click();
    await expect(page).toHaveURL(path);
  }
});

test("Today lists a task due today under To do and says how many are from earlier", async ({
  page,
}) => {
  await openApp(page, "/tasks/today");
  const list = await createList(page, "E2E-T Today list");
  await createTask(page, {
    list,
    title: "E2E-T due today",
    dueDate: isoDay(0),
  });
  await createTask(page, { list, title: "E2E-T overdue", dueDate: isoDay(-2) });
  await createTask(page, { list, title: "E2E-T later", dueDate: isoDay(5) });
  await page.reload();
  await expect(page.getByRole("region", { name: "From earlier" })).toContainText(
    /\d+ from earlier/,
    { timeout: TIMEOUTS.login },
  );
  await expect(
    page
      .getByRole("list", { name: "To do" })
      .getByText("E2E-T due today"),
  ).toBeVisible();
  await expect(page.getByText("E2E-T later")).toHaveCount(0);
  await page.getByRole("treeitem", { name: /^Upcoming/ }).click();
  await expect(page.getByText("E2E-T later")).toBeVisible();
});

test("a day of the week strip in Upcoming scrolls the list to that day, and Today has no strip", async ({
  page,
}) => {
  await openApp(page, "/tasks/today");
  const list = await createList(page, "E2E-T Week list");
  await createTask(page, { list, title: "E2E-T tomorrow", dueDate: isoDay(1) });
  await createTask(page, {
    list,
    title: "E2E-T next month",
    dueDate: isoDay(40),
  });
  await page.reload();
  // Today is the agenda alone: no week strip there, it lives in Upcoming.
  await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible({ timeout: TIMEOUTS.login });
  await expect(page.getByTestId("week-strip")).toHaveCount(0);
  await page.getByRole("treeitem", { name: /^Upcoming/ }).click();
  const strip = page.getByTestId("week-strip");
  await expect(strip).toBeVisible({ timeout: TIMEOUTS.login });
  // Sunday has no tomorrow in its Monday-to-Sunday week: use the first day of the week instead.
  const inWeek = new Date().getDay() !== 0;
  const target = isoDay(inWeek ? 1 : -6);
  const date = new Date(`${target}T12:00:00`);
  const label = new RegExp(
    `^${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][date.getDay()]} ${date.getDate()} `,
  );
  await strip.getByRole("button", { name: label }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/upcoming\\?day=${target}$`));
  const upcoming = page.getByTestId("week-strip");
  await expect(upcoming.getByRole("button")).toHaveCount(7);
  if (inWeek) {
    await expect(upcoming.getByRole("button", { name: label })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByText("E2E-T tomorrow")).toBeInViewport();
  }
  // Choosing the day again scrolls back to it after the list was moved.
  await page.getByText("E2E-T next month").scrollIntoViewIfNeeded();
  if (inWeek) {
    await upcoming.getByRole("button", { name: label }).click();
    await expect(page.getByText("E2E-T tomorrow")).toBeInViewport();
  }
});

test("creates a task from the create dialog and completes it", async ({
  page,
}) => {
  await openApp(page, "/tasks/inbox");
  await page
    .getByRole("toolbar", { name: "Tools" })
    .getByRole("button", { name: "New task", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "New task" });
  await dialog
    .getByRole("combobox", { name: "Task title" })
    .fill("E2E-T dialog task");
  await dialog.getByRole("button", { name: "Create task" }).click();
  const row = page
    .getByTestId("task-row")
    .filter({ hasText: "E2E-T dialog task" });
  await expect(row).toBeVisible();

  await row.getByRole("checkbox").click();
  // The completed task leaves the open tasks.
  await expect(row).toHaveCount(0);
  await expect
    .poll(
      async () => (await tasksNamed(page, "E2E-T dialog task"))[0]?.completed,
    )
    .toBe(true);
});

test("quick add reads natural language: the date word and the #tag", async ({
  page,
}) => {
  await openApp(page, "/tasks/inbox");
  const field = page
    .getByRole("main")
    .getByRole("combobox", { name: "Add a task" });
  await field.fill("E2E-T Order skirting boards Friday #renovation");
  await expect(page.getByText(/Lands in/)).toBeVisible();
  await field.press("Enter");

  const row = page
    .getByTestId("task-row")
    .filter({ hasText: "E2E-T Order skirting boards" });
  await expect(row).toBeVisible();
  await expect(row).toContainText("renovation");
  await expect
    .poll(
      async () =>
        (await tasksNamed(page, "E2E-T Order skirting boards")).length,
    )
    .toBe(1);
  const [task] = await tasksNamed(page, "E2E-T Order skirting boards");
  expect(task?.title).toBe("E2E-T Order skirting boards");
  expect(task?.tag).toBe("renovation");
  // The next Friday, a day within the coming week.
  const due = new Date(`${task?.dueDate.slice(0, 10)}T12:00:00`);
  expect(due.getDay()).toBe(5);
  expect(due.getTime()).toBeGreaterThan(Date.now());
});

test("the N key focuses the quick-add field", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  await page.getByRole("main").click({ position: { x: 5, y: 300 } });
  await page.keyboard.press("n");
  await expect(
    page.getByRole("main").getByRole("combobox", { name: "Add a task" }),
  ).toBeFocused();
});

test("completing a recurring task creates the next one", async ({ page }) => {
  await openApp(page, "/tasks/today");
  const list = await createList(page, "E2E-T Repeat list");
  const due = isoDay(0);
  await createTask(page, {
    list,
    title: "E2E-T weekly chore",
    dueDate: due,
    recurrence: {
      type: "weekly",
      interval: 1,
      endType: "never",
      anchorDate: due,
    },
  });
  await page.goto(`/tasks/today`);
  const row = page
    .getByTestId("anytime-row")
    .filter({ hasText: "E2E-T weekly chore" });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
  await row.getByRole("checkbox").click();
  await expect(row).toHaveCount(0);
  await expect
    .poll(async () =>
      (await tasksNamed(page, "E2E-T weekly chore"))
        .map((t) => t.completed)
        .sort(),
    )
    .toEqual([false, true]);

  const tasks = await tasksNamed(page, "E2E-T weekly chore");
  const done = tasks.find((t) => t.completed);
  const next = tasks.find((t) => !t.completed);
  expect(done?.dueDate.slice(0, 10)).toBe(due);
  expect(next?.dueDate.slice(0, 10)).toBe(isoDay(7));
});

test("drags a task onto a list in the pane to move it", async ({ page }) => {
  await openApp(page, "/tasks/today");
  const from = await createList(page, "E2E-T Move from");
  const to = await createList(page, "E2E-T Move to");
  await createTask(page, {
    list: from,
    title: "E2E-T mover",
    dueDate: isoDay(0),
  });
  await page.reload();
  // Dragged from the list's own view: Today shows every task due today in the workspace, and tasks that specs running in
  // parallel make, complete and delete there move this row under the pointer while it is being dragged.
  await page.getByRole("treeitem", { name: /^E2E-T Move from/ }).click();
  const row = page.getByTestId("task-row").filter({ hasText: "E2E-T mover" });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
  await synced(page);
  await dragTo(page, row.getByRole("button", { name: "E2E-T mover" }), page.getByRole("treeitem", { name: /^E2E-T Move to/ }));
  await expect(page.getByText("Moved “E2E-T mover” to E2E-T Move to")).toBeVisible();
  // The row leaves the list it was dragged from.
  await expect(row).toHaveCount(0);
  await expect
    .poll(async () => (await tasksNamed(page, "E2E-T mover"))[0]?.list, { timeout: TIMEOUTS.navigation })
    .toBe(to);
});

test("dropping a task on an empty day of Upcoming gives it that date", async ({
  page,
}) => {
  await openApp(page, "/tasks/upcoming");
  const list = await createList(page, "E2E-T Day drop list");
  await createTask(page, {
    list,
    title: "E2E-T day dropper",
    dueDate: isoDay(10),
  });
  // The starter tasks sit on the next few days: they step aside, so that those days are empty, and come back afterwards.
  const putBack = await clearUpcomingDays(page, isoDay(60));
  try {
    await dropOnAnEmptyDay(page);
  } finally {
    await putBack();
  }
});

async function dropOnAnEmptyDay(page: Page): Promise<void> {
  await page.reload();
  const row = page
    .getByTestId("task-row")
    .filter({ hasText: "E2E-T day dropper" });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
  await synced(page);
  // Every day from tomorrow to Sunday is a section, empty ones included; the last one with no task on it takes the drop.
  const empty = page
    .locator("[data-day-section]")
    .filter({ has: page.getByTestId("empty-day") })
    .last();
  await expect(empty).toBeVisible();
  const day = await empty.getAttribute("data-day-section");
  expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  // Other specs add and remove tasks above this day (Overdue, Today) while the drag travels, which moves the sections:
  // release only once this day's slot says it takes the drop, pointing at it again if it moved away.
  const target = page.locator(`[data-day-section="${day}"]`);
  await dragHover(page, row.getByRole("button", { name: "E2E-T day dropper" }), target);
  await expect(async () => {
    const box = await target.boundingBox();
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 2 });
    await expect(target.getByTestId("empty-day")).toHaveText("Drop to move here", { timeout: 1_000 });
  }).toPass({ timeout: TIMEOUTS.navigation });
  await page.mouse.up();
  await expect
    .poll(
      async () =>
        (await tasksNamed(page, "E2E-T day dropper"))[0]?.dueDate.slice(0, 10),
      { timeout: TIMEOUTS.navigation },
    )
    .toBe(day);
  // The row now sits in that day's section.
  await expect(
    page
      .locator(`[data-day-section="${day}"]`)
      .getByTestId("task-row")
      .filter({ hasText: "E2E-T day dropper" }),
  ).toBeVisible();
}

test("moves a task with the task menu and the list picker", async ({
  page,
}) => {
  await openApp(page, "/tasks/today");
  const from = await createList(page, "E2E-T Pick from");
  await createList(page, "E2E-T Pick to");
  await createTask(page, {
    list: from,
    title: "E2E-T picked",
    dueDate: isoDay(0),
  });
  await page.reload();
  await page.getByRole("treeitem", { name: /^E2E-T Pick from/ }).click();
  const row = page.getByTestId("task-row").filter({ hasText: "E2E-T picked" });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to…" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "E2E-T Pick to" }).click();
  await dialog.getByRole("button", { name: "Move to E2E-T Pick to" }).click();
  // The task left the list it was in.
  await expect(row).toHaveCount(0);
});

test("opens a task in the side panel, edits it and it saves by itself", async ({
  page,
}) => {
  await openApp(page, "/tasks/today");
  const list = await createList(page, "E2E-T Panel list");
  await createTask(page, {
    list,
    title: "E2E-T panel task",
    dueDate: isoDay(0),
    priority: "High",
  });
  await page.reload();
  const row = page
    .getByTestId("anytime-row")
    .filter({ hasText: "E2E-T panel task" });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
  await row.getByRole("button", { name: "E2E-T panel task" }).click();

  const panel = page.getByTestId("side-panel");
  // One scroll, no tabs: the bar says what the panel holds, and the activity is its last section.
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(page.getByText(/^Task in E2E-T/)).toBeVisible();
  await expect(panel.getByTestId("task-activity")).toBeVisible();
  await expect(panel.getByRole("textbox", { name: "Task title" })).toHaveValue(
    "E2E-T panel task",
  );
  await expect(panel.getByRole("button", { name: /^Priority/ })).toContainText(
    "High",
  );
  // No Save or Cancel buttons: it saves as you type.
  await expect(
    panel.getByRole("button", { name: /^(save|cancel)$/i }),
  ).toHaveCount(0);
  await panel
    .getByRole("textbox", { name: "Task title" })
    .fill("E2E-T panel renamed");
  // The panel also shows a "Loading…" status while its list loads: wait for the one that says Saved.
  await expect(panel.getByRole("status").filter({ hasText: "Saved" })).toBeVisible({
    timeout: 5000,
  });
  await expect
    .poll(async () => (await tasksNamed(page, "E2E-T panel renamed")).length)
    .toBe(1);

  await panel.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("E2E-T panel renamed")).toHaveCount(0);
});

test("a trashed task list hides its tasks from Today and Upcoming, and restoring brings them back", async ({
  page,
}) => {
  await openApp(page, "/tasks/today");
  const list = await createList(page, "E2E-T Trash list");
  await createTask(page, {
    list,
    title: "E2E-T trash today",
    dueDate: isoDay(0),
  });
  await createTask(page, {
    list,
    title: "E2E-T trash later",
    dueDate: isoDay(4),
  });
  await page.reload();
  await expect(page.getByText("E2E-T trash today")).toBeVisible({
    timeout: TIMEOUTS.login,
  });
  await page.getByRole("treeitem", { name: /^Upcoming/ }).click();
  await expect(page.getByText("E2E-T trash later")).toBeVisible();

  const headers = {
    Authorization: await page.evaluate(
      () =>
        (
          JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as {
            token?: string;
          }
        ).token ?? "",
    ),
  };
  await page.request.delete(`/api/items/${list}`, { headers });
  await expect(page.getByText("E2E-T trash later")).toHaveCount(0, {
    timeout: 10_000,
  });
  await page.getByRole("treeitem", { name: /^Today/ }).click();
  await expect(page.getByText("E2E-T trash today")).toHaveCount(0);

  await page.request.post(
    `/api/items/${(await itemNamed(page, "E2E-T Trash list"))?.id ?? list}/restore`,
    { headers },
  );
  await expect(page.getByText("E2E-T trash today")).toBeVisible({
    timeout: 10_000,
  });
  await page.getByRole("treeitem", { name: /^Upcoming/ }).click();
  await expect(page.getByText("E2E-T trash later")).toBeVisible();
});
