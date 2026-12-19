/**
 * @file tasks-saved-views.spec.ts
 * @description End-to-end tests of Tasks: a saved view of a filter (saved, listed in the pane, reopened after a reload, deleted with Undo), pasting several lines into quick add ("Add 3 tasks", one Undo), stepping Upcoming with [ and ], and the Logbook with "Mark not done".
 *
 * Each test makes its own "E2E-R ..." tasks in a list of its own and removes them when it is done.
 */
import { expect, test, type Page } from "@playwright/test";
import { cleanUp, createList, createTask, isoDay, openApp, synced, tasksNamed } from "./tasks-helpers";

test.describe.configure({ mode: "serial" });

test.afterEach(async ({ page }) => {
  await cleanUp(page, "E2E-R ");
});

const row = (page: Page, title: string) => page.getByTestId("task-row").filter({ hasText: title });

test("a filter is saved as a view, listed in the pane, and still there after a reload", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-R views");
  await createTask(page, { list, title: "E2E-R due soon", dueDate: isoDay(0) });
  await createTask(page, { list, title: "E2E-R no date" });
  await page.reload();
  await synced(page);
  await page.goto("/tasks/all");
  await page.getByRole("button", { name: /^Filter/ }).click();
  await page.getByRole("menu").getByText("This week", { exact: true }).click();
  await page.getByRole("button", { name: "Save as view" }).click();
  await page.getByLabel("Name of the view").fill("E2E-R this week");
  await page.getByLabel("Name of the view").press("Enter");
  await expect(page).toHaveURL(/view=sv_/);
  await expect(page.getByRole("button", { name: "Saved view E2E-R this week" })).toBeVisible();
  await expect(row(page, "E2E-R due soon")).toBeVisible();
  await expect(row(page, "E2E-R no date")).toHaveCount(0);

  // The view reaches the server a moment after it is saved (the push is debounced); a reload before that would read the server's older list.
  await expect.poll(async () => page.evaluate(async () => {
    const auth = JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as { token?: string; record?: { id?: string } };
    const res = await fetch(`/api/collections/users/records/${auth.record?.id}?fields=preferences`, { headers: { Authorization: auth.token ?? "" } });
    return JSON.stringify(((await res.json()) as { preferences?: unknown }).preferences ?? {});
  }), { timeout: 10_000 }).toContain("E2E-R this week");
  await page.reload();
  await synced(page);
  await expect(row(page, "E2E-R due soon")).toBeVisible();
  await expect(row(page, "E2E-R no date")).toHaveCount(0);
  await page.goto("/tasks/inbox");
  await page.getByRole("treeitem", { name: /E2E-R this week/ }).click();
  await expect(page).toHaveURL(/tasks\/all\?view=sv_/);

  await page.getByRole("button", { name: "Saved view E2E-R this week" }).click();
  await page.getByLabel("Name of the view").fill("E2E-R renamed");
  await page.getByLabel("Name of the view").press("Enter");
  await expect(page.getByRole("button", { name: "Saved view E2E-R renamed" })).toBeVisible();
  await page.getByRole("button", { name: "Saved view E2E-R renamed" }).click();
  await page.getByRole("button", { name: "Delete view" }).click();
  await expect(page.getByRole("treeitem", { name: /E2E-R renamed/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(page.getByRole("treeitem", { name: /E2E-R renamed/ })).toBeVisible();
  // Leave nothing behind: delete it for good.
  await page.getByRole("button", { name: "Saved view E2E-R renamed" }).click();
  await page.getByRole("button", { name: "Delete view" }).click();
  await expect(page.getByRole("treeitem", { name: /E2E-R renamed/ })).toHaveCount(0);
});

test("pasting lines offers Add N tasks, reads each line, and one Undo takes them back", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApp(page, "/tasks/inbox");
  const field = page.getByRole("combobox", { name: "Add a task" });
  await field.click();
  await page.evaluate(() => navigator.clipboard.writeText("- E2E-R milk !1\n- E2E-R eggs tomorrow\n- E2E-R bread"));
  await field.press("ControlOrMeta+v");
  await page.getByRole("button", { name: "Add 3 tasks" }).click();
  await expect(page.getByText("3 tasks added")).toBeVisible();
  await expect.poll(async () => (await tasksNamed(page, "E2E-R")).length).toBe(3);
  const eggs = (await tasksNamed(page, "E2E-R eggs"))[0];
  expect(eggs?.dueDate.slice(0, 10)).toBe(isoDay(1));
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(async () => (await tasksNamed(page, "E2E-R")).length).toBe(0);
});

test("[ and ] step Upcoming a day at a time and never before today", async ({ page }) => {
  await openApp(page, "/tasks/upcoming");
  await page.keyboard.press("]");
  await expect(page).toHaveURL(new RegExp(`day=${isoDay(1)}`));
  await page.keyboard.press("]");
  await expect(page).toHaveURL(new RegExp(`day=${isoDay(2)}`));
  await page.keyboard.press("[");
  await page.keyboard.press("[");
  await page.keyboard.press("[");
  await expect(page).toHaveURL(new RegExp(`day=${isoDay(0)}`));
});

test("the Logbook lists completed tasks by day and Mark not done brings one back, with Undo", async ({ page }) => {
  await openApp(page, "/tasks/inbox");
  const list = await createList(page, "E2E-R logbook");
  await createTask(page, { list, title: "E2E-R finished", completed: true, completedAt: new Date().toISOString() });
  await page.reload();
  await synced(page);
  await page.goto("/tasks/logbook");
  await expect(page.getByRole("heading", { name: "Logbook", level: 1 })).toBeVisible();
  const entry = page.getByTestId("logbook-row").filter({ hasText: "E2E-R finished" });
  await expect(entry).toBeVisible();
  await expect(page.getByRole("region", { name: "Today" })).toBeVisible();
  await entry.getByRole("checkbox").click();
  await expect(page.getByText(/not done/).first()).toBeVisible();
  await expect(entry).toHaveCount(0);
  await expect.poll(async () => (await tasksNamed(page, "E2E-R finished"))[0]?.completed).toBe(false);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(entry).toBeVisible();
});
