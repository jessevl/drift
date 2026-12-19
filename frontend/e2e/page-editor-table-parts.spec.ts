/**
 * @file page-editor-table-parts.spec.ts
 * @description The table's remaining parts in the page editor: marks and links in
 * cells drawn and kept through an edit (and Ctrl+B in a cell stored), the column edge dragged for a column's width (one stored width
 * for every cell of the column, never under 50 px), a Markdown table pasted on a line (header row, alternating rows, 180 px columns),
 * a wide pasted table showing its first columns, and on a phone the row and column menus as sheets that change the table by touch.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem, docOf, uniqueToken } from "./page-helpers";

test.setTimeout(90_000);

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

type Leaf = { text?: string; bold?: boolean; type?: string; props?: Record<string, unknown>; children?: Leaf[] };
type Cell = { props: Record<string, unknown>; children: Leaf[] };
type StoredTable = { value: Array<{ props: Record<string, unknown>; children: Array<{ children: Cell[] }> }> };

const paragraph = (id: string, order: number, words: string) => ({ id, type: "Paragraph", meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: "paragraph", children: [{ text: words }], props: { nodeType: "block" } }] });
const cellOf = (id: string, children: Leaf[]) => ({ id, type: "table-data-cell", children, props: { width: 200, asHeader: false, backgroundColor: null } });
const tableOf = (rows: Leaf[][][], order = 1) => ({
  id: "t",
  type: "AdvancedTable",
  meta: { order, depth: 0 },
  value: [{ id: "t-e", type: "table", props: { headerColumn: false, headerRow: false, columnBackgroundColors: {} }, children: rows.map((cells, r) => ({ id: `r${r}`, type: "table-row", props: { backgroundColor: null }, children: cells.map((leaves, c) => cellOf(`c${r}${c}`, leaves)) })) }],
});

async function openNext(page: Page, doc: Record<string, unknown>): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Table parts ${token}.dpage`, doc });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  return id;
}

const tableIn = (page: Page) => page.getByTestId("page-editor-surface").locator("table").first();
const cellAt = (table: Locator, r: number, c: number) => table.locator("tr").nth(r).locator("td, th").nth(c);

async function storedTable(page: Page, id: string): Promise<StoredTable["value"][number] | undefined> {
  const doc = JSON.parse(await docOf(page, id)) as Record<string, { type?: string }>;
  return (Object.values(doc).find((b) => b?.type === "AdvancedTable") as StoredTable | undefined)?.value[0];
}

async function pasteText(page: Page, text: string): Promise<void> {
  await page.evaluate((value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

test("a cell's bold text and link are drawn and kept through an edit, and Ctrl+B in a cell is stored", async ({ page }) => {
  const link: Leaf = { type: "link", props: { url: "https://example.com", target: "_blank", rel: "noreferrer" }, children: [{ text: "site" }] };
  const id = await openNext(page, { a: paragraph("a", 0, "Intro"), t: tableOf([[[{ text: "see " }, link, { text: " now" }], [{ text: "big", bold: true }, { text: " deal" }]], [[{ text: "plain words" }], [{ text: "" }]]]) });
  const table = tableIn(page);
  await expect(cellAt(table, 0, 0).locator('a[href="https://example.com"]')).toHaveText("site");
  await expect(cellAt(table, 0, 1).locator("strong")).toHaveText("big");

  await cellAt(table, 0, 0).click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await cellAt(table, 1, 0).click();
  await page.keyboard.press("End");
  for (let i = 0; i < 5; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+b");
  await expect(cellAt(table, 1, 0).locator("strong")).toHaveText("words");

  await expect.poll(async () => {
    const stored = await storedTable(page, id);
    const [first, second] = stored?.children ?? [];
    return [first?.children[0]?.children, first?.children[1]?.children, second?.children[0]?.children.map((leaf) => [leaf.text, leaf.bold === true])];
  }, { timeout: 15_000 }).toEqual([
    [{ text: "see " }, expect.objectContaining({ type: "link", props: expect.objectContaining({ url: "https://example.com" }), children: [{ text: "site" }] }), { text: " now!" }],
    [{ text: "big", bold: true }, { text: " deal" }],
    [["plain ", false], ["words", true]],
  ]);
});

test("dragging a column's edge sets its width on every cell of the column, never under 50 px, as one Undo step", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const id = await openNext(page, { a: paragraph("a", 0, "Intro"), t: tableOf([[[{ text: "a" }], [{ text: "b" }]], [[{ text: "c" }], [{ text: "d" }]]]) });
  const table = tableIn(page);
  // The caret is in the table, so Undo after the drag is the page's.
  await cellAt(table, 1, 1).click();
  await cellAt(table, 0, 0).hover();
  const edge = cellAt(table, 0, 0).locator(".yoopta-table-resize-handle");
  const box = await edge.boundingBox();
  if (!box) throw new Error("no column edge");
  const before = (await cellAt(table, 0, 0).boundingBox())?.width ?? 0;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await cellAt(table, 0, 0).boundingBox())?.width ?? 0)).toBeGreaterThan(before + 40);
  const widths = async () => (await storedTable(page, id))?.children.map((row) => row.children[0]?.props.width);
  await expect.poll(async () => Number((await widths())?.[0]), { timeout: 15_000 }).toBeGreaterThan(before + 40);
  const [top, bottom] = (await widths()) ?? [];
  expect(top).toBe(bottom);

  // Dragged far left, the column stops at 50 px.
  const again = await cellAt(table, 0, 0).locator(".yoopta-table-resize-handle").boundingBox();
  if (!again) throw new Error("no column edge");
  await page.mouse.move(again.x + again.width / 2, again.y + again.height / 2);
  await page.mouse.down();
  await page.mouse.move(again.x - 600, again.y + again.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await widths())?.[0], { timeout: 15_000 }).toBe(50);

  // One Undo takes the whole drag back.
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await widths())?.[0], { timeout: 15_000 }).toBe(top);
});

test("a Markdown table pasted on an empty line becomes a table with a header row and alternating rows, 180 px columns", async ({ page }) => {
  const id = await openNext(page, { a: paragraph("a", 0, "Intro"), b: paragraph("b", 1, "") });
  await page.locator('[data-yoopta-block-id="b"] [data-element-type]').click();
  await pasteText(page, ["| Name | Age |", "| --- | --- |", "| Ann | 31 |", "| Bob | 42 |"].join("\n"));
  const table = tableIn(page);
  await expect(table.locator("tr")).toHaveCount(3);
  await expect(cellAt(table, 0, 0)).toHaveText("Name");
  await expect.poll(async () => {
    const stored = await storedTable(page, id);
    return {
      headerRow: stored?.props.headerRow,
      alternatingRows: stored?.props.alternatingRows,
      widths: stored?.children.flatMap((row) => row.children.map((cell) => cell.props.width)),
      texts: stored?.children.map((row) => row.children.map((cell) => cell.children.map((leaf) => leaf.text).join(""))),
    };
  }, { timeout: 15_000 }).toEqual({ headerRow: true, alternatingRows: true, widths: [180, 180, 180, 180, 180, 180], texts: [["Name", "Age"], ["Ann", "31"], ["Bob", "42"]] });
});

test("a wide table pasted on a line shows its first columns", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openNext(page, { a: paragraph("a", 0, "Intro"), b: paragraph("b", 1, "") });
  await page.locator('[data-yoopta-block-id="b"] [data-element-type]').click();
  const cols = 14;
  const row = (r: number) => `| ${Array.from({ length: cols }, (_, j) => `cell ${r}-${j} with some text`).join(" | ")} |`;
  await pasteText(page, [row(0), `|${" --- |".repeat(cols)}`, row(1), row(2)].join("\n"));
  const scroll = page.getByTestId("table-scroll");
  await expect(scroll).toBeVisible();
  expect(await scroll.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await page.waitForTimeout(300);
  expect(await scroll.evaluate((el) => el.scrollLeft)).toBe(0);
  await expect(page.getByText("cell 0-0 with some text")).toBeInViewport();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the row and column menus open as sheets and change the table by touch", async ({ page }) => {
    const id = await openNext(page, { a: paragraph("a", 0, "Intro"), t: tableOf([[[{ text: "a" }], [{ text: "b" }]], [[{ text: "c" }], [{ text: "d" }]]]) });
    const table = tableIn(page);
    await cellAt(table, 0, 0).tap();
    await page.getByRole("button", { name: "Row options" }).first().tap();
    const rowSheet = page.getByRole("dialog", { name: "Row options" });
    await expect(rowSheet).toBeVisible();
    await rowSheet.getByText("Insert below", { exact: true }).tap();
    await expect(rowSheet).toBeHidden();
    await expect(table.locator("tr")).toHaveCount(3);

    await cellAt(table, 0, 1).tap();
    await page.getByRole("button", { name: "Column 2 options" }).tap();
    const columnSheet = page.getByRole("dialog", { name: "Column options" });
    await expect(columnSheet).toBeVisible();
    await columnSheet.getByText("Insert right", { exact: true }).tap();
    await expect(columnSheet).toBeHidden();
    await expect(table.locator("tr").first().locator("td, th")).toHaveCount(3);

    const texts = async () => (await storedTable(page, id))?.children.map((row) => row.children.map((cell) => cell.children.map((leaf) => leaf.text).join("")));
    await expect.poll(texts, { timeout: 15_000 }).toEqual([["a", "b", ""], ["", "", ""], ["c", "d", ""]]);
  });
});
