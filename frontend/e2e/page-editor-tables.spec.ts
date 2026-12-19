/**
 * @file page-editor-tables.spec.ts
 * @description The table in the page editor on real pages: /table and typing, Tab,
 * Shift+Tab, Enter and Shift+Enter, one cell typed in saved as one row; 31 pasted rows, the header row, Convert to database and Undo;
 * a spreadsheet's HTML table pasted on a line with its "Make it a database" chip; an old stored table opening unchanged with its
 * banner; the row and column menus and the quick add buttons; a new table fitting the text column; and a phone (390×844, touch).
 */
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem, docOf, recordOf, uniqueToken } from "./page-helpers";

test.setTimeout(90_000);

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

const oldDocument = JSON.parse(readFileSync(new URL("../src/editor/plugins/table/testdata/oldAdvancedTable.json", import.meta.url), "utf8")) as Record<string, unknown>;
const paragraph = (id: string, order: number, words: string) => ({ id, type: "Paragraph", meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: "paragraph", children: [{ text: words }], props: { nodeType: "block" } }] });
const cellOf = (id: string, text: string) => ({ id, type: "table-data-cell", children: [{ text }], props: { width: 200, asHeader: false, backgroundColor: null } });
const tableOf = (rows: string[][], order = 1) => ({
  id: "t",
  type: "AdvancedTable",
  meta: { order, depth: 0 },
  value: [{ id: "t-e", type: "table", props: { headerColumn: false, headerRow: false, columnBackgroundColors: {} }, children: rows.map((texts, r) => ({ id: `r${r}`, type: "table-row", props: { backgroundColor: null }, children: texts.map((text, c) => cellOf(`c${r}${c}`, text)) })) }],
});

/** Makes a page through the API and opens it. */
async function openNext(page: Page, doc?: Record<string, unknown>): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Tables ${token}.dpage`, ...(doc ? { doc } : {}) });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  return id;
}

const surface = (page: Page) => page.getByTestId("page-editor-surface");
const tableIn = (page: Page) => surface(page).locator("table").first();
const cellAt = (table: Locator, r: number, c: number) => table.locator("tr").nth(r).locator("td, th").nth(c);
type StoredTable = { value: Array<{ props: Record<string, unknown>; children: Array<{ id: string; children: Array<{ children: Array<{ text: string }> }> }> }> };
/** The stored table block's texts, row by row. */
async function storedTexts(page: Page, id: string): Promise<string[][]> {
  const doc = JSON.parse(await docOf(page, id)) as Record<string, { type?: string }>;
  const table = Object.values(doc).find((b) => b?.type === "AdvancedTable") as StoredTable | undefined;
  return table?.value[0]?.children.map((row) => row.children.map((cell) => cell.children.map((leaf) => leaf.text).join(""))) ?? [];
}

/** Pastes at the caret, as a copy would: each format by its type. */
async function pasteData(page: Page, formats: Record<string, string>): Promise<void> {
  await page.evaluate((value) => {
    const anchor = window.getSelection()?.anchorNode;
    const target = (anchor instanceof Element ? anchor : anchor?.parentElement) ?? document.activeElement;
    const data = new DataTransfer();
    for (const [type, text] of Object.entries(value)) data.setData(type, text);
    target?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, formats);
}

test("/table makes a table; Tab, Shift+Tab, Enter and Shift+Enter move and write, and one cell typed in is saved", async ({ page }) => {
  const id = await openNext(page, { a: paragraph("a", 0, "") });
  await page.locator('[data-yoopta-block-id="a"]').click();
  await page.keyboard.type("/table", { delay: 20 });
  await expect(page.getByText("Rows and columns of text, with colors and headers")).toBeVisible();
  await page.keyboard.press("Enter");
  const table = tableIn(page);
  await expect(table).toBeVisible();
  const rows = table.locator("tr");
  const rowCount = await rows.count();
  const cols = await rows.first().locator("td, th").count();
  expect(cols).toBeGreaterThan(1);

  await cellAt(table, 0, cols - 1).click();
  await page.keyboard.type("L", { delay: 15 });
  await page.keyboard.press("Tab");
  await page.keyboard.type("N", { delay: 15 });
  await expect(cellAt(table, 1, 0)).toContainText("N");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("End");
  await page.keyboard.type("M", { delay: 15 });
  await expect(cellAt(table, 0, cols - 1)).toContainText("LM");
  await expect(rows).toHaveCount(rowCount);

  await cellAt(table, 0, 0).click();
  await page.keyboard.type("A", { delay: 15 });
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("B", { delay: 15 });
  expect((await cellAt(table, 0, 0).innerText()).replace(/\s+/g, " ").trim()).toBe("A B");
  await page.keyboard.press("Enter");
  await page.keyboard.type("D", { delay: 15 });
  // Enter puts the caret at the start of the cell below.
  await expect(cellAt(table, 1, 0)).toContainText("DN");
  // Backspace at a cell's start leaves the cells as they are.
  await page.keyboard.press("Home");
  await page.keyboard.press("Backspace");
  await expect(cellAt(table, 0, 0)).toContainText("B");
  await expect(cellAt(table, 1, 0)).toContainText("DN");

  await cellAt(table, rowCount - 1, cols - 1).click();
  await page.keyboard.press("Tab");
  await page.keyboard.type("W", { delay: 15 });
  await expect(rows).toHaveCount(rowCount + 1);
  await expect(cellAt(table, rowCount, 0)).toContainText("W");
  await expect.poll(async () => (await storedTexts(page, id))[rowCount]?.[0], { timeout: 15_000 }).toBe("W");
  expect((await storedTexts(page, id))[0]?.[0]).toBe("A\nB");
});

test("31 pasted rows grow the table; with the header row it converts to a database, and Undo brings the table back", async ({ page }) => {
  const id = await openNext(page, { a: paragraph("a", 0, "Intro"), t: tableOf([["", ""], ["", ""]]) });
  const table = tableIn(page);
  await cellAt(table, 0, 0).click();
  const rows = ["Name\tQty\tState", ...Array.from({ length: 30 }, (_, i) => `Item ${i + 1}\t${(i + 1) * 5}\t${i % 3 === 0 ? "Open" : "Done"}`)];
  await pasteData(page, { "text/plain": rows.join("\n") });
  await expect(table.locator("tr")).toHaveCount(31);
  await expect(table).toContainText("Item 30");

  await table.hover();
  await page.getByRole("button", { name: "Table options" }).click();
  await page.getByText("Header row").click();
  await page.getByText("Convert to database").click();
  const sheet = page.getByTestId("convert-sheet");
  await expect(sheet).toBeVisible();
  await expect(page.getByTestId("convert-rows")).toHaveText("30 rows, 3 fields");
  await page.getByRole("button", { name: "Convert", exact: true }).click();

  await expect(page.getByTestId("base-embed")).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(surface(page).locator("table")).toHaveCount(0);
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain("ItemEmbed");

  await page.getByTestId("toast").getByRole("button", { name: "Undo" }).click();
  await expect(tableIn(page)).toContainText("Item 30");
  await expect(page.getByTestId("base-embed")).toHaveCount(0);
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).not.toContain("ItemEmbed");
});

test("a spreadsheet's table pasted on a line becomes a table with a header row and offers \"Make it a database\"", async ({ page }) => {
  const id = await openNext(page, { a: paragraph("a", 0, "") });
  await page.locator('[data-yoopta-block-id="a"]').click();
  const html = "<table><thead><tr><th>Name</th><th>Qty</th></tr></thead><tbody><tr><td>Ann</td><td>3</td></tr><tr><td>Bo</td><td>4</td></tr></tbody></table>";
  await pasteData(page, { "text/html": html, "text/plain": "Name\tQty\nAnn\t3\nBo\t4" });
  await expect(tableIn(page)).toContainText("Bo");
  const chip = page.getByTestId("table-paste-chip");
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(page.getByTestId("convert-rows")).toHaveText("2 rows, 2 fields");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.poll(() => storedTexts(page, id), { timeout: 15_000 }).toEqual([["Name", "Qty"], ["Ann", "3"], ["Bo", "4"]]);
});

test("a page saved by the advanced table opens unchanged, with its banner and every row", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Old table ${token}.dpage`, doc: oldDocument });
  const before = (await recordOf(page, id, "doc")).doc;
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  const banner = page.getByTestId("table-compat-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("unsorted and unfiltered");
  for (const text of ["Figs", "Apples", "Plums", "Pears"]) await expect(surface(page)).toContainText(text);
  await page.waitForTimeout(2000);
  expect((await recordOf(page, id, "doc")).doc).toEqual(before);
});

test("the row and column menus and the quick add buttons change the table, and each change is saved", async ({ page }) => {
  const id = await openNext(page, { a: paragraph("a", 0, "Intro"), t: tableOf([["a", "b"], ["c", "d"]]) });
  const table = tableIn(page);
  await cellAt(table, 0, 0).hover();
  await page.getByRole("button", { name: "Row options" }).first().click();
  await page.getByRole("button", { name: "Insert below" }).or(page.getByRole("menuitem", { name: "Insert below" })).click();
  await expect(table.locator("tr")).toHaveCount(3);
  await expect(cellAt(table, 2, 0)).toHaveText("c");

  await cellAt(table, 2, 0).hover();
  await page.getByRole("button", { name: "Row options" }).nth(2).click();
  await page.getByRole("button", { name: "Move up" }).or(page.getByRole("menuitem", { name: "Move up" })).click();
  await expect(cellAt(table, 1, 0)).toHaveText("c");

  await cellAt(table, 0, 1).hover();
  await page.getByRole("button", { name: "Column 2 options" }).click();
  await page.getByRole("button", { name: "Delete column" }).or(page.getByRole("menuitem", { name: "Delete column" })).click();
  await expect(table.locator("tr").first().locator("td, th")).toHaveCount(1);

  await table.hover();
  await page.getByRole("button", { name: "Add column" }).click();
  await page.keyboard.type("new", { delay: 15 });
  await expect(cellAt(table, 0, 1)).toHaveText("new");
  await page.getByRole("button", { name: "Add row" }).click();
  await expect(table.locator("tr")).toHaveCount(4);
  await expect.poll(() => storedTexts(page, id), { timeout: 15_000 }).toEqual([["a", "new"], ["c", ""], ["", ""], ["", ""]]);
});

test("a new /table fits the text column", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openNext(page, { a: paragraph("a", 0, "") });
  await page.locator('[data-yoopta-block-id="a"]').click();
  await page.keyboard.type("/table", { delay: 30 });
  await page.keyboard.press("Enter");
  await expect(tableIn(page)).toBeVisible();
  const fit = () =>
    page.evaluate(() => {
      const table = document.querySelector<HTMLElement>('[data-testid="page-editor-surface"] table');
      const box = table?.closest<HTMLElement>('[data-testid="table-scroll"]');
      if (!table || !box) return { overflow: -1, cutOff: true };
      return { overflow: box.scrollWidth - box.clientWidth, cutOff: table.getBoundingClientRect().right > box.getBoundingClientRect().right + 1 };
    });
  await expect.poll(fit).toEqual({ overflow: 0, cutOff: false });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a tap puts the caret in a cell, typing fills it, and Add row adds a row by touch", async ({ page }) => {
    const id = await openNext(page, { a: paragraph("a", 0, "Intro"), t: tableOf([["a", "b", "c"], ["d", "e", "f"]]) });
    const table = tableIn(page);
    await cellAt(table, 1, 1).tap();
    await page.keyboard.press("End");
    await page.keyboard.type("x", { delay: 20 });
    await expect(cellAt(table, 1, 1)).toHaveText("ex");
    await page.getByRole("button", { name: "Add row" }).tap();
    await expect(table.locator("tr")).toHaveCount(3);
    await page.keyboard.type("y", { delay: 20 });
    await expect(cellAt(table, 2, 0)).toHaveText("y");
    // The table fits the phone's width or scrolls inside its own box; the page itself never scrolls sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await expect.poll(() => storedTexts(page, id), { timeout: 15_000 }).toEqual([["a", "b", "c"], ["d", "ex", "f"], ["y", "", ""]]);
  });
});
