/**
 * @file palette-mentions-and-tree.spec.ts
 * @description End-to-end tests of features that other specs do not cover: the command palette's preview pane and "Create page “q”", an `@` mention of a task showing "Mentioned in" on the task, the Upcoming week strip, a completed task folding into "Completed today" with Undo, the Drive split button's menu, reordering pages in the tree with Alt+Arrow, and the empty folder's illustration.
 *
 * Each test names its items with a token of its own and removes them afterwards.
 */
import { expect, test } from "@playwright/test";
import dayjs from "dayjs";
import { TIMEOUTS, openSignedIn } from "./test-config";
import {
  cleanUp as cleanUpItems,
  createItem,
  docOf,
  expectCaretInBlock,
  firstBlockText,
  openPage,
  recordOf,
  session,
  uniqueToken,
} from "./page-helpers";
import {
  cleanUp as cleanUpTasks,
  createList,
  createTask,
  isoDay,
  openApp,
  synced,
  tasksNamed,
} from "./tasks-helpers";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUpTasks(page, token);
  await cleanUpItems(page, token);
});

test('the palette previews the highlighted item, and "Create page “q”" makes it and opens it', async ({
  page,
}) => {
  await openSignedIn(page, "/drive");
  await expect(page.getByRole("main")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  await page.keyboard.type("welcome to drift");
  await expect(dialog.getByRole("option").first()).toContainText(
    "Welcome to Drift",
  );
  await expect(dialog.getByTestId("item-preview-pane")).toContainText(
    "Welcome to Drift",
  );

  await dialog.getByRole("combobox").fill(`Zed ${token}`);
  // Nothing matches: a plain line says so above the Create rows.
  await expect(dialog.getByTestId("palette-nothing")).toHaveText(`Nothing found for “Zed ${token}”`, { timeout: TIMEOUTS.navigation });
  await dialog
    .getByRole("option", { name: new RegExp(`^Create page “Zed ${token}”`) })
    .click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/i\//);
  const id = decodeURIComponent(
    new URL(page.url()).pathname.split("/")[2] ?? "",
  );
  // The new page reaches the server through the sync queue.
  await synced(page);
  await expect
    .poll(async () => String((await recordOf(page, id, "name")).name), {
      timeout: 15_000,
    })
    .toContain(`Zed ${token}`);
});

test('an @ mention of a task in a page shows the page under "Mentioned in" on the task', async ({
  page,
}) => {
  await openApp(page, "/tasks/all");
  const list = await createList(page, `Mention list ${token}.dtasks`);
  const title = `Mention task ${token}`;
  await createTask(page, { list, title });
  const id = await openPage(page, `Mention page ${token}`);
  await firstBlockText(page).click();
  await expectCaretInBlock(page);
  await page.keyboard.type("@");
  await page.keyboard.type(token, { delay: 5 });
  await page
    .locator('[id^="item-picker-task-"]')
    .filter({ hasText: title })
    .click();
  await expect
    .poll(
      async () =>
        (await docOf(page, id)).includes(
          (await tasksNamed(page, title))[0]?.id ?? "none",
        ),
      { timeout: 15_000 },
    )
    .toBe(true);

  await page.goto("/tasks/all");
  await synced(page);
  await page
    .getByTestId("task-row")
    .filter({ hasText: title })
    .getByRole("button", { name: new RegExp(title) })
    .click();
  const mentions = page.getByTestId("task-mentions");
  await expect(mentions).toContainText(`Mention page ${token}`, {
    timeout: TIMEOUTS.login,
  });
});

test("clicking another day of Upcoming's week strip opens the list at that day, and Back returns", async ({
  page,
}) => {
  // Today is the agenda alone and has no strip; the week strip lives on Upcoming, where a day is in the URL.
  await openApp(page, "/tasks/upcoming");
  const list = await createList(page, `Strip list ${token}.dtasks`);
  // The strip is the week from Monday to Sunday: the neighbour day is tomorrow, or yesterday on a Sunday.
  const offset = dayjs().day() === 0 ? -1 : 1;
  const rowOf = (text: string) =>
    page.getByTestId("task-row").filter({ hasText: text });
  await createTask(page, {
    list,
    title: `Strip other ${token}`,
    dueDate: isoDay(offset),
  });
  await page.reload();
  await synced(page);

  const day = page
    .getByRole("group", { name: "This week" })
    .getByRole("button", {
      name: new RegExp(`^${dayjs().add(offset, "day").format("dddd D MMMM")},`),
    });
  await day.click();
  await expect(page).toHaveURL(
    new RegExp(`/tasks/upcoming\\?day=${isoDay(offset)}$`),
  );
  if (offset > 0) {
    await expect(rowOf(`Strip other ${token}`)).toBeVisible({
      timeout: TIMEOUTS.login,
    });
    await expect(day).toHaveAttribute("aria-pressed", "true");
  }
  await page.goBack();
  await expect(page).toHaveURL(/\/tasks\/upcoming$/);
});

test('a completed task folds into "Completed today" and Undo brings it back', async ({
  page,
}) => {
  await openApp(page, "/tasks/today", { agenda: true });
  const list = await createList(page, `Done list ${token}.dtasks`);
  const title = `Done task ${token}`;
  await createTask(page, { list, title, dueDate: isoDay(0) });
  await page.reload();
  await synced(page);
  // Today is the agenda: a task due today without a time sits under To do.
  const row = page.getByTestId("anytime-row").filter({ hasText: title });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.login });

  await row.getByRole("checkbox").click();
  // The circle fills, the title stays struck for a second, the row folds away, and only then is the task completed.
  await expect(row).toHaveCount(0, { timeout: TIMEOUTS.navigation });
  const group = page.getByRole("region", { name: "Completed today" });
  await expect(
    group.getByRole("button", { name: /^Completed today · \d+/ }),
  ).toBeVisible();
  await expect
    .poll(async () => (await tasksNamed(page, title))[0]?.completed, { timeout: TIMEOUTS.navigation })
    .toBe(true);
  await group.getByRole("button", { name: /^Completed today/ }).click();
  await expect(group.getByText(title)).toBeVisible();

  await page.getByRole("button", { name: "Undo" }).click();
  // Undo writes to the server through the sync queue, so poll the record for as long as a sync takes.
  await expect
    .poll(async () => (await tasksNamed(page, title))[0]?.completed, {
      timeout: TIMEOUTS.navigation,
    })
    .toBe(false);
  await expect(
    page.getByTestId("anytime-row").filter({ hasText: title }),
  ).toBeVisible();
});

test('the Drive "New folder" split button opens the add menu: where, then the other things to make', async ({
  page,
}) => {
  await openSignedIn(page, "/drive");
  await expect(page.getByRole("main")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  const bar = page.getByRole("toolbar", { name: "Tools" });
  await expect(
    bar.getByRole("button", { name: "New folder", exact: true }),
  ).toBeVisible();
  await bar.getByRole("button", { name: "More create options" }).click();
  const menu = page.getByTestId("create-panel");
  // The drive root is the place; a folder is the main thing, so it is not a tile as well.
  await expect(
    menu.getByRole("region", { name: "Where" }).getByRole("button", { pressed: true }),
  ).toContainText("Drive");
  await expect(menu.getByRole("button", { name: /^New folder/ })).toBeVisible();
  await expect(
    menu.getByRole("button", { name: "Page", exact: true }),
  ).toBeVisible();
  await expect(
    menu.getByRole("button", { name: "Upload files" }),
  ).toBeVisible();
  await expect(
    menu.getByRole("button", { name: "Folder", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

test("Alt+ArrowDown on a subpage in the Pages tree moves it below its sibling and keeps focus on it", async ({
  page,
}) => {
  // The subpages of a page of its own: reordering renumbers the siblings, and the starter pages are not ours to touch.
  const id = await openPage(page, `Reorder ${token}`);
  // Add subpage lives in the page's "..." menu (PageA's bar has Saved, people, Share and "...").
  await page
    .locator("[data-docked-bar]")
    .getByRole("button", { name: "More", exact: true })
    .click();
  // The page's own actions lead its menu: Add subpage is the first row.
  await page.getByRole("menuitem", { name: "Add subpage" }).click();
  // The new subpage opens; the parent is reopened to see what it became.
  await expect(page.getByLabel("Page title")).toHaveValue("Untitled");
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-properties")).toContainText("1 subpage", {
    timeout: 15_000,
  });
  await expect
    .poll(async () => (await recordOf(page, id, "parent")).parent, {
      timeout: 30_000,
    })
    .not.toBe("");
  const folderId = String((await recordOf(page, id, "parent")).parent);
  const { token: auth } = await session(page);
  const untitled = await page.request.get("/api/collections/items/records", {
    headers: { Authorization: auth },
    params: { filter: `parent = '${folderId}' && id != '${id}'`, fields: "id" },
  });
  for (const sub of (
    (await untitled.json()) as { items: Array<{ id: string }> }
  ).items)
    await page.request.delete(`/api/items/${sub.id}`, {
      headers: { Authorization: auth },
    });
  await createItem(page, {
    type: "page",
    name: `Aaa ${token}.dpage`,
    parent: folderId,
  });
  await createItem(page, {
    type: "page",
    name: `Bbb ${token}.dpage`,
    parent: folderId,
  });

  await page.goto("/pages");
  const tree = page.getByRole("tree", { name: "Pages" });
  const parent = tree.getByRole("treeitem", {
    name: new RegExp(`Reorder ${token}`),
  });
  await expect(parent).toBeVisible({ timeout: TIMEOUTS.login });
  await parent.focus();
  await page.keyboard.press("ArrowRight");
  const subpages = tree.getByRole("treeitem", { name: /^(Aaa|Bbb) / });
  await expect(subpages).toHaveCount(2);
  await expect(subpages.first()).toContainText("Aaa");
  await subpages.first().focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(subpages.first()).toContainText("Bbb");
  await expect(subpages.last()).toContainText("Aaa");
  await expect(subpages.last()).toBeFocused();

  // The move offers Undo in a toast, and Ctrl+Z (outside the editor) undoes it.
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(subpages.first()).toContainText("Aaa");
  await expect(subpages.last()).toContainText("Bbb");
});

test("an empty folder shows the illustrated empty state with its action", async ({
  page,
}) => {
  await openSignedIn(page, "/drive");
  await expect(page.getByRole("main")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  const id = await createItem(page, { type: "folder", name: `Empty ${token}` });
  await page.goto(`/drive/f/${id}`);
  const empty = page.getByTestId("children-empty");
  await expect(empty).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(empty).toContainText("This folder is empty");
  // The Drive's section picture (the glass folder with papers), not the generic line art.
  await expect(empty.locator("svg").first()).toBeVisible();
  await expect(empty.getByRole("button", { name: "New page" })).toBeVisible();
});
