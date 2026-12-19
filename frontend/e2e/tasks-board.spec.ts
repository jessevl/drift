/**
 * @file tasks-board.spec.ts
 * @description End-to-end tests of the task board against the real backend: full-height columns with counts, "No section" first, cards with the due date, the subtask ring and the tags, a dashed gap that opens while a card is dragged over a column, dropping a card in another column (which changes its section), and the quiet "Add task" row.
 *
 * Each test makes its own "E2E-B ..." lists and tasks through the record API and removes them when it is done.
 */
import { dragHover } from "./drag-helpers";
import { expect, test } from "@playwright/test";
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

test.afterEach(async ({ page }) => {
  await cleanUp(page, "E2E-B ");
});

const BOARD_DOC = {
  sections: [
    { id: "todo", name: "To do", order: 0 },
    { id: "doing", name: "Doing", order: 1 },
  ],
  viewSettings: { mode: "board", groupBy: "section" },
};

test("the board has 'No section' first, counts, cards with a due date, a subtask ring and tags, and an add row", async ({
  page,
}) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-B Board list", BOARD_DOC);
  await createTask(page, { list, title: "E2E-B Loose card", dueDate: isoDay(0) });
  await createTask(page, {
    list,
    title: "E2E-B Plumber",
    sectionId: "todo",
    dueDate: isoDay(0),
    dueTime: 600,
    tag: "renovation",
    priority: "High",
    subtasks: [
      { id: "a", title: "One", completed: true },
      { id: "b", title: "Two", completed: false },
      { id: "c", title: "Three", completed: false },
    ],
  });
  await createTask(page, { list, title: "E2E-B Tiles", sectionId: "todo", dueDate: isoDay(-1) });
  await page.goto(`/i/${list}`);
  await synced(page);

  const columns = page.getByTestId("board-column");
  await expect(columns.first()).toHaveAccessibleName("No section", { timeout: TIMEOUTS.login });
  await expect(columns.nth(1)).toHaveAccessibleName("To do");
  await expect(columns.nth(2)).toHaveAccessibleName("Doing");
  await expect(columns.nth(1).getByTestId("board-count")).toHaveText("2");
  await expect(columns.first().getByTestId("board-count")).toHaveText("1");

  const card = columns.nth(1).getByTestId("task-row").filter({ hasText: "E2E-B Plumber" });
  await expect(card.getByTestId("due-badge")).toContainText("Today 10:00");
  await expect(card.getByTestId("progress-ring")).toBeVisible();
  await expect(card).toContainText("1/3");
  await expect(card).toContainText("renovation");
  await expect(columns.nth(1).getByTestId("task-row").filter({ hasText: "E2E-B Tiles" }).getByTestId("due-badge")).toHaveText("Overdue");

  // Columns are full height: the empty one is as tall as the one with cards.
  const tall = await columns.nth(1).boundingBox();
  const empty = await columns.nth(2).boundingBox();
  expect(Math.round(empty?.height ?? 0)).toBe(Math.round(tall?.height ?? -1));
  await expect(columns.nth(2).getByRole("button", { name: "Add task to Doing" })).toBeVisible();
});

test("dragging a card over a column opens a dashed gap, and dropping it changes its section", async ({
  page,
}) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-B Drag list", BOARD_DOC);
  await createTask(page, { list, title: "E2E-B Mover", sectionId: "todo" });
  await createTask(page, { list, title: "E2E-B Resident", sectionId: "doing" });
  await page.goto(`/i/${list}`);
  await synced(page);

  const mover = page.getByTestId("task-row").filter({ hasText: "E2E-B Mover" });
  const doing = page.getByRole("region", { name: "Doing" });
  await expect(mover).toBeVisible({ timeout: TIMEOUTS.login });
  const resident = doing.getByTestId("task-row").filter({ hasText: "E2E-B Resident" });
  await dragHover(page, mover, resident, { targetPosition: { x: 40, y: 8 } });
  await expect(doing.getByTestId("board-gap")).toBeVisible();
  // The card stays behind, dimmed.
  await expect(mover).toHaveClass(/opacity-40/);
  await page.mouse.up();

  await expect(doing.getByTestId("task-row").filter({ hasText: "E2E-B Mover" })).toBeVisible({ timeout: TIMEOUTS.login });
  await expect(page.getByTestId("board-gap")).toHaveCount(0);
  await synced(page);
  const token = await page.evaluate(() => (JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as { token?: string }).token ?? "");
  // The sync boat can say Synced before the change is queued, so poll the server rather than read it once.
  await expect
    .poll(async () => {
      const response = await page.request.get("/api/collections/tasks/records", {
        headers: { Authorization: token },
        params: { filter: "title = 'E2E-B Mover'", fields: "sectionId" },
      });
      return ((await response.json()) as { items: Array<{ sectionId: string }> }).items[0]?.sectionId;
    }, { timeout: 10_000 })
    .toBe("doing");
});
