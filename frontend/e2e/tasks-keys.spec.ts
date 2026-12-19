/**
 * @file tasks-keys.spec.ts
 * @description End-to-end tests of the keyboard and the undo of the task views: j/k move a visible focus, X completes, Delete deletes, Cmd/Ctrl+Z takes the last action back, T and W set the due date, nothing fires while typing, a bulk action gives one toast that undoes all, the Due picker of the bulk bar closes after a day, and the "Completed" toast appears at the tick (not 1.4 s later).
 *
 * Each test makes its own "E2E-K ..." tasks in the Inbox through the record API and removes them when it is done.
 */
import { expect, test } from "@playwright/test";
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
  await cleanUp(page, "E2E-K ");
});

async function seed(
  page: import("@playwright/test").Page,
  titles: string[],
): Promise<void> {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-K list");
  for (const title of titles)
    await createTask(page, { list, title, dueDate: isoDay(0) });
  await page.reload();
  await synced(page);
}

const row = (page: import("@playwright/test").Page, title: string) =>
  page.getByTestId("task-row").filter({ hasText: title });

test("plain Backspace leaves the task alone, Ctrl+Backspace deletes it with Undo", async ({ page }) => {
  await seed(page, ["E2E-K back one", "E2E-K back two"]);
  await openApp(page, "/tasks/all");
  await expect(row(page, "E2E-K back one")).toBeVisible();
  for (let i = 0; i < 40 && !(await row(page, "E2E-K back one").getAttribute("data-key-focus")); i++) await page.keyboard.press("j");
  await expect(row(page, "E2E-K back one")).toHaveAttribute("data-key-focus", "true");
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(400);
  await expect(row(page, "E2E-K back one")).toBeVisible();
  await expect(page.getByText(/^Deleted/)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Backspace");
  await expect(row(page, "E2E-K back one")).toHaveCount(0);
  await expect(page.getByText('Deleted “E2E-K back one”')).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(row(page, "E2E-K back one")).toBeVisible();
});

test("j and k move a visible focus, X completes, Delete deletes and Ctrl+Z brings the task back", async ({
  page,
}) => {
  await seed(page, ["E2E-K one", "E2E-K two", "E2E-K three"]);
  await openApp(page, "/tasks/all");
  await expect(row(page, "E2E-K one")).toBeVisible();
  // Focus the first E2E-K row by walking with j until it is focused.
  for (
    let i = 0;
    i < 40 && !(await row(page, "E2E-K one").getAttribute("data-key-focus"));
    i++
  )
    await page.keyboard.press("j");
  await expect(row(page, "E2E-K one")).toHaveAttribute(
    "data-key-focus",
    "true",
  );
  const focused = page.locator('[data-key-focus="true"]');
  const first = await focused.getAttribute("data-task-id");
  await page.keyboard.press("j");
  await expect(focused).toHaveCount(1);
  await expect(focused).not.toHaveAttribute("data-task-id", first ?? "");
  await page.keyboard.press("k");
  await expect(focused).toHaveAttribute("data-task-id", first ?? "");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await expect(focused).toHaveAttribute("data-task-id", first ?? "");
  await expect(row(page, "E2E-K one")).toHaveAttribute(
    "data-key-focus",
    "true",
  );

  await page.keyboard.press("Delete");
  await expect(row(page, "E2E-K one")).toHaveCount(0);
  await expect(page.getByText('Deleted “E2E-K one”')).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(row(page, "E2E-K one")).toBeVisible();
  await expect(page.locator(`[data-key-focus="true"]`)).toContainText("E2E-K"); // the keys act on a task of this test

  // X completes the focused row (it lingers, then leaves) and Ctrl+Z reopens it.
  await page.keyboard.press("w");
  await expect(page.getByText(/due /).first()).toBeVisible();
  await page.keyboard.press("Control+z");
  await page.keyboard.press("x");
  await expect
    .poll(
      async () =>
        (await tasksNamed(page, "E2E-K ")).filter((t) => t.completed).length,
      { timeout: 15_000 },
    )
    .toBe(1);
  await page.keyboard.press("Control+z");
  await expect
    .poll(
      async () =>
        (await tasksNamed(page, "E2E-K ")).filter((t) => t.completed).length,
      { timeout: 15_000 },
    )
    .toBe(0);
});

test("a bulk complete gives one toast and one undo; typing in a field fires no key", async ({
  page,
}) => {
  await seed(page, ["E2E-K a", "E2E-K b"]);
  await openApp(page, "/tasks/all");
  await row(page, "E2E-K a")
    .locator("button")
    .last()
    .click({ modifiers: ["ControlOrMeta"] });
  await row(page, "E2E-K b")
    .locator("button")
    .last()
    .click({ modifiers: ["ControlOrMeta"] });
  const pill = page.getByTestId("task-selection-pill");
  await expect(pill).toBeVisible();
  await pill.getByRole("button", { name: "Complete" }).click();
  await expect(page.getByText("2 tasks completed")).toBeVisible();
  await expect
    .poll(
      async () =>
        (await tasksNamed(page, "E2E-K ")).filter((t) => t.completed).length,
    )
    .toBe(2);
  await page.getByRole("button", { name: "Undo" }).last().click();
  await expect
    .poll(
      async () =>
        (await tasksNamed(page, "E2E-K ")).filter((t) => t.completed).length,
    )
    .toBe(0);

  // Typing "x" in the quick add field does not complete anything.
  await page.keyboard.press("n");
  await page.keyboard.type("xjt");
  await expect(row(page, "E2E-K a")).toBeVisible();
});

test("the bulk Due picker offers Next week and closes after a day is picked", async ({
  page,
}) => {
  await seed(page, ["E2E-K p", "E2E-K q"]);
  await openApp(page, "/tasks/all");
  await row(page, "E2E-K p")
    .locator("button")
    .last()
    .click({ modifiers: ["ControlOrMeta"] });
  await row(page, "E2E-K q")
    .locator("button")
    .last()
    .click({ modifiers: ["ControlOrMeta"] });
  await page
    .getByTestId("task-selection-pill")
    .getByRole("button", { name: "Due" })
    .click();
  const picker = page
    .getByRole("dialog", { name: "Choose a due date" })
    .or(page.getByLabel("Choose a due date"));
  await expect(
    picker.first().getByRole("button", { name: "Next week" }),
  ).toBeVisible();
  await picker.first().getByRole("button", { name: "Next week" }).click();
  await expect(page.getByLabel("Choose a due date")).toHaveCount(0);
  await expect(page.getByText(/2 tasks due/)).toBeVisible();
  await expect
    .poll(async () => {
      const due = new Set(
        (await tasksNamed(page, "E2E-K ")).map((t) => t.dueDate.slice(0, 10)),
      );
      return due.size === 1 ? new Date(`${[...due][0]}T12:00:00`).getDay() : -1;
    })
    .toBe(1);
  await page.keyboard.press("Control+z");
  await expect
    .poll(async () =>
      (await tasksNamed(page, "E2E-K ")).every(
        (t) => t.dueDate.slice(0, 10) === isoDay(0),
      ),
    )
    .toBe(true);
});

test("the Completed toast is up at the tick, before the row has folded away", async ({
  page,
}) => {
  await seed(page, ["E2E-K tick"]);
  await openApp(page, "/tasks/all");
  const start = Date.now();
  await row(page, "E2E-K tick").getByRole("checkbox").click();
  await expect(page.getByText('Completed “E2E-K tick”')).toBeVisible();
  expect(Date.now() - start).toBeLessThan(400);
  // Undo before the write cancels the tick: the task stays open.
  await page.getByRole("button", { name: "Undo" }).last().click();
  await page.waitForTimeout(1700);
  await expect(row(page, "E2E-K tick")).toBeVisible();
  expect((await tasksNamed(page, "E2E-K tick"))[0]?.completed).toBe(false);
});
