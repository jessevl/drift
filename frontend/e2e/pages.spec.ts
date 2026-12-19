/**
 * @file pages.spec.ts
 * @description End-to-end tests of pages against the real backend: write, format, add a to-do and a table, reload and find the content; edit offline and sync; page folders (add a subpage, convert back, rename); embeds; the cover; today's journal.
 * Based on planneer@a73f6b2:frontend/e2e/notes.spec.ts and offline.spec.ts
 *
 * Each test names its items with a token of its own and removes them afterwards.
 */
import { expect, test } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import {
  cleanUp,
  createItem,
  docOf,
  expectCaretInBlock,
  firstBlockText,
  openPage,
  recordOf,
  session,
  uniqueToken,
} from "./page-helpers";
import { createList, createTask, isoDay, tasksNamed } from "./tasks-helpers";

test.describe.configure({ mode: "serial" });

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

// The first block's text, in either page editor (page-helpers firstBlockText).
const editorOf = firstBlockText;

test("typing, formatting, a to-do and a table survive a reload", async ({
  page,
}) => {
  const id = await openPage(page, `Editor spec ${token}`);
  await editorOf(page).click();
  await expectCaretInBlock(page);
  await page.keyboard.type("Hello **bold** world ");
  await expect(page.locator("strong").first()).toBeVisible();
  await page.waitForTimeout(500);
  await page.keyboard.press("Enter");
  // Each shortcut turns the block into another and moves the caret, so typing waits for it.
  await page.keyboard.type("- ");
  await page.waitForTimeout(500);
  await page.keyboard.type("[ ] ");
  await page.waitForTimeout(800);
  await page.keyboard.type("Buy milk");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400); // an empty to-do turns into a paragraph, which moves the caret
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
  await page.keyboard.type("/table");
  await expect(
    page.getByText("Rows and columns of text, with colors and headers"),
  ).toBeVisible();
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");

  await expect(page.getByTestId("page-editor-surface")).toContainText(
    "Hello bold world",
  );
  await expect
    .poll(() => docOf(page, id), { timeout: 15_000 })
    .toContain("AdvancedTable");
  await expect
    .poll(() => docOf(page, id), { timeout: 15_000 })
    .toContain("Buy milk");

  await page.reload();
  const surface = page.getByTestId("page-editor-surface");
  await expect(surface).toContainText("Hello", {
    timeout: TIMEOUTS.navigation,
  });
  await expect(surface).toContainText("Buy milk");
  await expect(
    surface.locator("table.yoopta-table").first(),
  ).toBeVisible();
  await expect(
    surface.locator("strong, [data-slate-leaf] strong").first(),
  ).toContainText("bold");
});

test("an edit made offline syncs when the connection returns", async ({
  page,
  context,
}) => {
  const id = await openPage(page, `Editor spec ${token}`);
  await editorOf(page).click();
  await page.keyboard.type("Online line");
  await expect
    .poll(() => docOf(page, id), { timeout: 15_000 })
    .toContain("Online line");

  await context.setOffline(true);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Offline line", { delay: 20 });
  await expect(page.getByTestId("page-editor-surface")).toContainText(
    "Offline line",
  );
  await page.waitForTimeout(1500);
  expect(await docOf(page, id).catch(() => "")).not.toContain("Offline line");

  await context.setOffline(false);
  await expect
    .poll(() => docOf(page, id), { timeout: 30_000 })
    .toContain("Offline line");
  await page.reload();
  await expect(page.getByTestId("page-editor-surface")).toContainText(
    "Offline line",
    { timeout: TIMEOUTS.navigation },
  );
});

test("page folders: a subpage turns a page into a folder, links still open it, convert back, rename keeps the index named alike", async ({
  page,
}) => {
  const id = await openPage(page, `Editor spec ${token}`);
  // Add subpage lives in the page's "..." menu (PageA's bar has Saved, people, Share and "...").
  await page
    .locator("[data-docked-bar]")
    .getByRole("button", { name: "More", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Add subpage" }).click();
  // Add subpage opens the new subpage; the parent is reopened to see what it became.
  await expect(page).not.toHaveURL(new RegExp(`/i/${id}$`), { timeout: 15_000 });
  await page.goto(`/i/${id}`);

  // The page is the index of a folder; the subpage is listed under it.
  await expect(
    page.getByRole("button", { name: "Convert back to page" }),
  ).toHaveCount(0);
  await expect(page.getByTestId("page-properties")).toContainText("1 subpage", {
    timeout: 15_000,
  });
  await expect
    .poll(async () => (await recordOf(page, id, "parent")).parent, {
      timeout: 30_000,
    })
    .not.toBe("");
  const folderId = String((await recordOf(page, id, "parent")).parent);
  const folder = await recordOf(page, folderId, "type,index,name");
  expect(folder).toMatchObject({ type: "folder", index: id });

  // The drive lists the page folder as one row, its index page, and never its subpages; opening the folder opens the page.
  await openSignedIn(page, "/drive");
  await expect(
    page.getByRole("row", {
      name: new RegExp(`Select Editor spec ${token}(\\.dpages?)?\\b`),
    }),
  ).toHaveCount(1, { timeout: TIMEOUTS.navigation });
  await expect(page.getByRole("row", { name: /Select Untitled/ })).toHaveCount(
    0,
  );
  await page.goto(`/drive/f/${folderId}`);
  await expect(page).toHaveURL(new RegExp(`/i/${id}`), {
    timeout: TIMEOUTS.navigation,
  });
  await expect(page.getByTestId("page-title")).toBeVisible();
  await expect(page.getByTestId("title-extension")).toHaveCount(0);

  // The original link still opens the page.
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-title-row")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });

  // Renaming the folder renames the index.
  const { token: auth } = await session(page);
  const renamed = await page.request.patch(
    `/api/collections/items/records/${folderId}`,
    { headers: { Authorization: auth }, data: { name: `Renamed ${token}` } },
  );
  expect(renamed.ok(), await renamed.text()).toBe(true);
  expect((await recordOf(page, id, "name")).name).toBe(
    `Renamed ${token}.dpage`,
  );

  // The folder holds more than its index until the subpage goes.
  const subs = await page.request.get("/api/collections/items/records", {
    headers: { Authorization: auth },
    params: { filter: `parent = '${folderId}' && id != '${id}'`, fields: "id" },
  });
  for (const sub of ((await subs.json()) as { items: Array<{ id: string }> })
    .items)
    await page.request.delete(`/api/items/${sub.id}`, {
      headers: { Authorization: auth },
    });
  await page.reload();
  await page.getByRole("button", { name: "Convert back to page" }).click();
  await expect
    .poll(async () => (await recordOf(page, id, "parent")).parent, {
      timeout: 30_000,
    })
    .toBe("");
});

test("an embedded page and an embedded task list show as cards, a task is completed inline, and deleting the block keeps the item", async ({
  page,
}) => {
  const id = await openPage(page, `Editor spec ${token}`);
  const target = await createItem(page, {
    type: "page",
    name: `Embed target ${token}.dpage`,
  });
  const list = await createList(page, `Embed list ${token}.tasks`);
  await createTask(page, { list, title: `Inline task ${token}` });
  await page.reload();
  await expect(page.getByTestId("page-editor-surface")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });

  for (const name of [
    `Embed target ${token}.dpage`,
    `Embed list ${token}.tasks`,
  ]) {
    // A new empty block below the last one, so the next embed does not replace the one before it.
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("/");
    // The menu scrolls its list as it opens, so the entry is clicked without waiting for it to settle.
    await page.getByRole("option", { name: /Embed existing/ }).click({ force: true });
    await page
      .getByRole("combobox", { name: "Search items" })
      .fill(name.replace(/\.[a-z]+$/, ""));
    // Outside the Drive a native item shows without its extension.
    const shown = name.replace(/\.[a-z]+$/, "");
    // The picker's own "Create … “<query>”" rows match the query too; pick the existing item.
    await page
      .locator('[role="option"]:not([id^="item-picker-create"])', { hasText: shown })
      .click();
    await expect(
      page.getByRole("region", { name: `Embedded ${shown}` }),
    ).toBeVisible();
  }
  await expect
    .poll(() => docOf(page, id), { timeout: 15_000 })
    .toContain(target);

  // The task list embed is live: ticking a task completes it right there.
  const embed = page.getByTestId("task-list-embed");
  await expect(embed).toContainText(`Inline task ${token}`);
  await embed
    .getByRole("checkbox", {
      name: new RegExp(`Complete .Inline task ${token}`),
    })
    .click();
  await expect
    .poll(
      async () =>
        (await tasksNamed(page, `Inline task ${token}`))[0]?.completed,
      { timeout: 15_000 },
    )
    .toBe(true);
  await expect(embed).toContainText("1 done");

  await page
    .getByRole("button", { name: "Remove the embed (the item stays)" })
    .first()
    .click();
  await expect
    .poll(() => docOf(page, id), { timeout: 15_000 })
    .not.toContain(target);
  expect((await recordOf(page, target, "name")).name).toContain("Embed target");
});

test("today's journal opens or makes the day's page in the Journal folder", async ({
  page,
}) => {
  await openSignedIn(page, "/pages");
  await page
    .getByTestId("journal-card")
    .getByRole("link", { name: /Write today|Open today/ })
    .click();
  await expect(page.getByTestId("page-title-row")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  const today = isoDay(); // the journal names its page by the local day, not the UTC one
  const { token: auth } = await session(page);
  // The page reaches the server through the sync queue, a moment after it shows.
  const journalPages = async () => {
    const found = await page.request.get("/api/collections/items/records", {
      headers: { Authorization: auth },
      params: {
        filter: `name ~ '${today}' && type = 'page' && deleted = ''`,
        fields: "id,name",
      },
    });
    return ((await found.json()) as { items: Array<{ id: string }> }).items;
  };
  await expect
    .poll(async () => (await journalPages()).length, { timeout: 15_000 })
    .toBeGreaterThan(0);
  const pages = await journalPages();
  // The day's page is not this test's by name, so it removes it itself.
  for (const made of pages) {
    await page.request.delete(`/api/items/${made.id}`, {
      headers: { Authorization: auth },
    });
    await page.request.delete(`/api/trash/${made.id}`, {
      headers: { Authorization: auth },
    });
  }
});

// A 1 x 1 PNG: enough for the picker to store an image cover.
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("an image cover can be repositioned by dragging it", async ({ page }) => {
  const id = await openPage(page, `Reposition spec ${token}`);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /Add cover|Change cover/ }).click();
  await page.getByRole("tab", { name: "Upload" }).click();
  await page.getByLabel("Choose an image").setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: PIXEL });
  const cover = page.getByTestId("page-cover");
  await expect(cover).toBeVisible({ timeout: 15_000 });
  await cover.hover();
  await page.getByRole("button", { name: "Reposition", exact: true }).click();
  const box = await cover.boundingBox();
  if (!box) throw new Error("The cover has no box");
  // Dragging the image up shows more of its lower part.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 40, { steps: 6 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Save position" }).click();
  await expect
    .poll(async () => ((await recordOf(page, id, "cover")).cover as { offsetY?: number } | null)?.offsetY ?? 50, { timeout: 15_000 })
    .toBeGreaterThan(50);
});

test("a page takes a wave cover", async ({ page }) => {
  const id = await openPage(page, `Editor spec ${token}`);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /Add cover|Change cover/ }).click();
  await page.getByRole("button", { name: "Ocean" }).click();
  await expect
    .poll(
      async () => JSON.stringify((await recordOf(page, id, "cover")).cover),
      { timeout: 15_000 },
    )
    .toContain("ocean");
});
