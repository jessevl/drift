/**
 * @file page-layout.spec.ts
 * @description End-to-end tests of pages: one title that is the file name, the bare icon button before the title, Add cover in the page menu, the one-list slash menu with aliases and recent blocks, the outline rail and the Pages home.
 *
 * Each test names its items with a token of its own and removes them afterwards.
 */
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import { cleanUp, createItem, docOf, expectCaretInBlock, openPage, recordOf, uniqueToken } from "./page-helpers";

test.describe.configure({ mode: "serial" });

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

test("a page has one title, and it is the file name", async ({ page }) => {
  const id = await openPage(page, `Title spec ${token}`);
  // One heading, no card around it, and the name without its extension in the field.
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByTestId("page-title-card")).toHaveCount(0);
  const title = page.getByRole("textbox", { name: "Page title" });
  await expect(title).toHaveValue(`Title spec ${token}`);
  await expect(page.getByTestId("title-extension")).toHaveCount(0); // the extension is not shown

  await title.fill(`Renamed ${token}`);
  await title.press("Enter");
  await expect
    .poll(async () => (await recordOf(page, id, "name")).name, { timeout: 15_000 })
    .toBe(`Renamed ${token}.dpage`);
});

test("the icon button is in front of the title and Add cover is in the page menu", async ({ page }) => {
  const id = await openPage(page, `Cover spec ${token}`);
  await expect(page.getByTestId("page-cover")).toHaveCount(0);
  // Nothing hovers above the title: no Add icon or Add cover row.
  await expect(page.getByRole("button", { name: "Add cover" })).toHaveCount(0);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Add cover" }).click();
  await page.getByRole("button", { name: "Ocean" }).click();
  await expect(page.getByTestId("page-cover")).toBeVisible();
  await expect
    .poll(async () => JSON.stringify((await recordOf(page, id, "cover")).cover), { timeout: 15_000 })
    .toContain("ocean");
  await page.getByTestId("page-cover").hover();
  await expect(page.getByRole("button", { name: "Change cover" })).toBeVisible();

  await page
    .getByTestId("page-title-row")
    .getByRole("button", { name: "Add icon and color" })
    .click();
  await expect(page.getByRole("dialog", { name: "Choose an icon" })).toBeVisible();
});

test("the slash menu is one list, finds blocks by alias and remembers recent blocks", async ({ page }) => {
  const id = await openPage(page, `Slash spec ${token}`);
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
  await page.keyboard.type("/");
  const menu = page.getByRole("listbox", { name: "Insert a block" });
  await expect(menu).toBeVisible();
  await expect(page.getByTestId("slash-preview")).toHaveCount(0);

  // "h2" is an alias: Heading 2 ranks first.
  await page.keyboard.type("h2");
  await expect(menu.getByRole("option", { selected: true })).toContainText("Heading 2");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");

  // The match is fuzzy: letters in order find a block ("tbl" finds Table), with the typed letters lit.
  await page.keyboard.type("tbl");
  await expect(menu.getByRole("option", { selected: true })).toContainText("Table");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");

  await page.keyboard.type("tod");
  await expect(menu.getByRole("option", { selected: true })).toContainText("To-do list");
  await expect(menu.getByTestId("slash-hint").first()).toContainText("Track tasks with checkboxes");
  await page.keyboard.press("Enter");
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain("TodoList");

  // The next menu lists the block just used first, under Recent.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expectCaretInBlock(page);
  await page.keyboard.type("/");
  await expect(menu.getByText("Recent", { exact: true })).toBeVisible();
  await expect(menu.getByRole("option").first()).toContainText("To-do list");
  await page.keyboard.press("Escape");
});

test("the outline rail follows the headings of the page", async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 900 });
  await openPage(page, `Outline spec ${token}`);
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
  // The page has loaded and synced, so a document applied while typing does not undo the keys.
  await expect(page.getByText("Synced")).toBeVisible();
  await page.keyboard.type("## ");
  // The shortcut turns the block into a heading and moves the caret, so typing waits for it.
  await page.waitForTimeout(500);
  await page.keyboard.type("Open decisions");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Some text");
  const rail = page.getByRole("navigation", { name: "On this page" });
  await expect(rail.getByRole("button", { name: "Open decisions" })).toBeVisible({ timeout: 15_000 });
  await expect(rail.getByRole("button", { name: "Open decisions" })).toHaveAttribute("aria-current", "location");
});

test("another tab's caret shows with a name, and the Saved indicator appears after an edit", async ({ page, context }) => {
  const id = await openPage(page, `Cursor spec ${token}`);
  const other = await context.newPage();
  await other.goto(`/i/${id}`);
  await expect(other.getByTestId("page-editor-surface")).toBeVisible({ timeout: TIMEOUTS.navigation });
  await other.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(other);
  await expect(other.getByText("Synced")).toBeVisible();
  await other.keyboard.type("Hello there");

  // The first tab sees the second one's caret, named, inside the editor.
  await expect(page.getByTestId("remote-cursor")).toHaveCount(1, { timeout: 20_000 });
  await expect(page.getByTestId("remote-cursor")).toContainText(/\S/);
  // The second tab saved: the indicator in its bar says so for a moment.
  await expect(other.getByTestId("save-indicator")).toHaveAttribute("data-status", /saving|saved/, { timeout: 15_000 });
  await other.close();
});

test("the Pages home has the Today card, templates and recent pages", async ({ page }) => {
  await openPage(page, `Home spec ${token}`);
  await page.goto("/pages");
  await expect(page.getByTestId("journal-card")).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(page.getByRole("list", { name: "Templates" }).getByRole("button")).toHaveCount(5);
  // The bar names the section; the landing has no heading or search field of its own.
  await expect(page.locator("#main").getByRole("searchbox", { name: "Search pages" })).toHaveCount(0);
  await expect(page.locator("#stage-title")).toHaveText("Pages");
  const recent = page.getByRole("list", { name: "Recent pages" });

  await recent.getByText(`Home spec ${token}`).click();
  await expect(page).toHaveURL(/\/i\//);
});

/** A page document of a leading H1 with the given text, then one paragraph. */
function docWithHeading(heading: string) {
  const block = (order: number, type: string, element: string, text: string) => ({
    id: `b${order}`,
    type,
    meta: { order, depth: 0 },
    value: [{ id: `e${order}`, type: element, children: [{ text }], props: { nodeType: "block" } }],
  });
  return { b0: block(0, "HeadingOne", "heading-one", heading), b1: block(1, "Paragraph", "paragraph", "Body text of the page") };
}

async function openMadePage(page: Page, name: string, doc: Record<string, unknown>): Promise<string> {
  await openPage(page, `${name} scratch`);
  const id = await createItem(page, { type: "page", name: `${name}.dpage`, doc });
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible({ timeout: TIMEOUTS.navigation });
  return id;
}

test("a leading heading that repeats the page name is absorbed once, and the stored document loses it", async ({ page }) => {
  const id = await openMadePage(page, `Twin ${token}`, docWithHeading(` twin ${token} `));
  const surface = page.getByTestId("page-editor-surface");
  await expect(surface.getByText("Body text of the page")).toBeVisible();
  // The title is the only H1 on the page; the duplicate is not drawn and is gone from the document.
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(surface.getByRole("heading")).toHaveCount(0);
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).not.toContain("HeadingOne");
  expect(await docOf(page, id)).toContain("Body text of the page");
  // Opening it again does not change anything: no second save, same single title.
  await page.reload();
  await expect(page.getByTestId("page-editor-surface").getByText("Body text of the page")).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  // The history has the page without its duplicate heading.
  const { token: auth } = await (await import("./page-helpers")).session(page);
  await expect
    .poll(async () => {
      const response = await page.request.get(`/api/items/${id}/download`, { headers: { Authorization: auth } });
      return response.ok() ? (await response.body()).includes(Buffer.from("HeadingOne")) : null;
    }, { timeout: 15_000 })
    .toBe(false);
});

test("a leading heading that differs from the page name stays", async ({ page }) => {
  const id = await openMadePage(page, `Other ${token}`, docWithHeading("A different opening heading"));
  const surface = page.getByTestId("page-editor-surface");
  await expect(surface.getByRole("heading", { name: "A different opening heading" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(2);
  await page.waitForTimeout(1500);
  expect(await docOf(page, id)).toContain("HeadingOne");
});

test("title, properties and body share one centered column, and the rail hangs in the margin", async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 900 });
  await openMadePage(page, `Column ${token}`, docWithHeading("Another heading"));
  const left = async (selector: ReturnType<Page["locator"]>) => (await selector.boundingBox())?.x ?? -1;
  // The icon button opens the title row, so it, the properties and the body share the column's left edge.
  const title = await left(page.getByTestId("page-title-row").getByRole("button").first());
  const body = await left(page.getByRole("heading", { name: "Another heading" }));
  expect(Math.abs(title - body)).toBeLessThanOrEqual(1);
  // Centered in the stage: the margins left and right of the column match.
  const stage = await page.getByRole("main").boundingBox();
  const column = await page.getByTestId("page-title-row").boundingBox();
  expect(stage && column).toBeTruthy();
  if (stage && column) expect(Math.abs(column.x - stage.x - (stage.x + stage.width - column.x - column.width))).toBeLessThanOrEqual(2);
  const rail = await page.getByTestId("page-rail").boundingBox();
  expect(rail && column && rail.x >= column.x + column.width).toBe(true);
});

test("the slash menu opens at the caret, below it near the top and above it near the bottom", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPage(page, `Anchor ${token}`);
  const menu = page.getByRole("listbox", { name: "Insert a block" });
  const sidebar = await page.getByRole("navigation", { name: "Views" }).first().boundingBox();
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
  await expect(page.getByText("Synced")).toBeVisible();
  await page.keyboard.type("/");
  await expect(menu).toBeVisible();
  const caret = await page.evaluate(() => {
    const range = window.getSelection()?.getRangeAt(0).getBoundingClientRect();
    return range ? { x: range.x, y: range.y, bottom: range.bottom } : null;
  });
  const near = await menu.boundingBox();
  expect(caret && near).toBeTruthy();
  if (caret && near) {
    expect(near.x).toBeGreaterThan(sidebar ? sidebar.x + sidebar.width : 0);
    expect(Math.abs(near.x - caret.x)).toBeLessThan(40);
    expect(near.y).toBeGreaterThanOrEqual(caret.bottom - 4);
    expect(near.y - caret.bottom).toBeLessThan(40);
  }
  await page.keyboard.press("Escape");
  // Enter pushes the caret down to the foot of the viewport, where the menu has no room below it.
  for (let i = 0; i < 30; i++) await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  // The editor scrolls the caret into view after the last Enter: type the slash once the caret has stopped moving.
  let lastY = Number.NaN;
  await expect
    .poll(async () => {
      const y = await page.evaluate(() => window.getSelection()?.getRangeAt(0).getBoundingClientRect().y ?? 0);
      const settled = y === lastY;
      lastY = y;
      return settled;
    }, { intervals: [150] })
    .toBe(true);
  await page.keyboard.type("/");
  await expect(menu).toBeVisible();
  // The menu settles above the caret (floating-ui measures after it mounts), so poll its box.
  await expect
    .poll(async () => {
      const box = await menu.boundingBox();
      const caretY = await page.evaluate(() => window.getSelection()?.getRangeAt(0).getBoundingClientRect().y ?? 0);
      return box ? box.y + box.height <= caretY + 4 && box.y >= 0 : false;
    }, { timeout: 5_000 })
    .toBe(true);
  await page.keyboard.press("Escape");
});

test("the Pages home shows four recent cards in one row and the rest behind Show all", async ({ page }) => {
  await openPage(page, `Row ${token} 0`);
  for (let i = 1; i <= 5; i++) await createItem(page, { type: "page", name: `Row ${token} ${i}.dpage` });
  await page.goto("/pages");
  const recent = page.getByRole("list", { name: "Recent pages" });
  await expect(recent.getByRole("listitem")).toHaveCount(4, { timeout: TIMEOUTS.navigation });
  const tops = await recent.getByRole("listitem").evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  await expect(recent.getByTestId("recent-cover")).toHaveCount(0);
  await page.getByRole("button", { name: /^Show all/ }).click();
  expect(await recent.getByRole("listitem").count()).toBeGreaterThan(4);
});
