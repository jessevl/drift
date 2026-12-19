/**
 * @file page-editor-columns.spec.ts
 * @description Columns (`__rowLayout`) in the page editor on real pages: a page with columns opens editable with
 * its blocks side by side (on the phone too), Enter in a column adds the line to that column and
 * the stored layout says so, Backspace on the last line of a column collapses the group, the slash menu's "Columns" makes two
 * paragraphs side by side (and is left out inside a column), a drag beside a block makes a group and a drag out of a column takes the
 * block out, a resize handle changes the stored widths, a toggle moves (by the keys and by a drag into columns) with its body, and
 * the page reopens the same.
 */
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem, docOf, uniqueToken } from "./page-helpers";

test.describe.configure({ mode: "serial" });
test.setTimeout(90_000);

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

const SAVED = { timeout: 15_000 };

type Entry = { groupId: string; columnIndex: number; orderInColumn: number };
type Layout = { blocks: Record<string, Entry>; groups: Record<string, { columnCount: number; columnWidths: number[] }> };
type Stored = Record<string, { id: string; type: string; meta: { order: number }; value: Array<{ children: Array<{ text: string }> }> }> & { __rowLayout?: Layout };

const block = (id: string, order: number, text: string) => ({
  id,
  type: "Paragraph",
  meta: { order, depth: 0 },
  value: [{ id: `${id}-e`, type: "paragraph", children: [{ text }], props: { nodeType: "block" } }],
});

/** A page: `top`, then a group of two columns (`a` and `a2` on the left, `b` on the right), then `end`. */
function columnsDoc(): Record<string, unknown> {
  return {
    top: block("top", 0, "Above the columns"),
    a: block("a", 1, "Left one"),
    a2: block("a2", 2, "Left two"),
    b: block("b", 3, "Right one"),
    end: block("end", 4, "Below the columns"),
    __rowLayout: {
      blocks: { a: { groupId: "cg-test01", columnIndex: 0, orderInColumn: 0 }, a2: { groupId: "cg-test01", columnIndex: 0, orderInColumn: 1 }, b: { groupId: "cg-test01", columnIndex: 1, orderInColumn: 0 } },
      groups: { "cg-test01": { columnCount: 2, columnWidths: [0.5, 0.5] } },
    },
  };
}

const blockAt = (page: Page, id: string) => page.locator(`[data-yoopta-block-id="${id}"]`);
const menuOf = (page: Page) => page.getByRole("listbox", { name: "Insert a block" });
const isBlock = (b: unknown): b is Stored[string] => !!b && typeof b === "object" && "value" in b;

/** The stored blocks' ids in the page's order. */
async function order(page: Page, id: string): Promise<string[]> {
  return Object.values(await stored(page, id))
    .filter(isBlock)
    .sort((x, y) => x.meta.order - y.meta.order)
    .map((b) => b.id);
}

/** Drags block `id` by its grip to (x, y), checking the mark (`mark`: a column drop's, else the drop line) before letting go. */
async function dragTo(page: Page, id: string, to: (box: { x: number; y: number; width: number; height: number }) => { x: number; y: number }, target: string, mark: "column" | "line" = "column"): Promise<void> {
  await blockAt(page, id).hover();
  const grip = page.getByRole("button", { name: "Drag to reorder" });
  await expect(grip).toBeVisible();
  const from = await grip.boundingBox();
  const box = await blockAt(page, target).boundingBox();
  if (!from || !box) throw new Error("no boxes");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 4, from.y + 30, { steps: 4 });
  const point = to(box);
  await page.mouse.move(point.x, point.y, { steps: 8 });
  await expect(page.getByTestId(mark === "column" ? "column-drop-mark" : "block-drop-line")).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId("column-drop-mark")).toHaveCount(0);
}

async function openNext(page: Page, doc: Record<string, unknown>): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Columns ${token}.dpage`, doc });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  return id;
}

/** A click on the click area under the page; the focus reaches the page a task later (as a person's first key waits for). */
async function tapTrailing(page: Page): Promise<void> {
  await page.getByTestId("page-editor-trailing-space").click();
  await expect(page.getByRole("textbox", { name: "Page content" })).toBeFocused();
}

/** Puts an empty line at the end of the page (under the last block, out of any column) and returns its id. */
async function createLine(page: Page): Promise<string> {
  await tapTrailing(page);
  return page.evaluate(() => {
    const blocks = document.querySelectorAll<HTMLElement>('[data-testid="page-editor"] [data-yoopta-block-id]');
    return blocks[blocks.length - 1]?.dataset.yooptaBlockId ?? "";
  });
}

async function stored(page: Page, id: string): Promise<Stored> {
  return JSON.parse(await docOf(page, id)) as Stored;
}

test("a page with columns opens editable, its blocks side by side in their columns", async ({ page }) => {
  await openNext(page, columnsDoc());
  await expect(page.getByTestId("page-editor")).toHaveAttribute("contenteditable", "true");
  const group = page.locator('[data-column-group-container="cg-test01"]');
  await expect(group).toBeVisible();
  await expect(group.locator('[data-column-index="0"] [data-yoopta-block-id]')).toHaveCount(2);
  await expect(group.locator('[data-column-index="1"] [data-yoopta-block-id]')).toHaveCount(1);
  const [a, a2, b, top, end] = await Promise.all(["a", "a2", "b", "top", "end"].map((id) => blockAt(page, id).boundingBox()));
  if (!a || !a2 || !b || !top || !end) throw new Error("a block is not drawn");
  // Side by side, the left column read top to bottom, the group between the blocks around it.
  expect(b.x).toBeGreaterThan(a.x + a.width);
  expect(Math.abs(b.y - a.y)).toBeLessThan(2);
  expect(a2.y).toBeGreaterThan(a.y);
  expect(a.y).toBeGreaterThan(top.y + top.height - 1);
  expect(end.y).toBeGreaterThan(a2.y + a2.height);
});

test("Enter in a column adds the line to that column; the layout is saved and the page opens the same again", async ({ page }) => {
  const id = await openNext(page, columnsDoc());
  await blockAt(page, "a2").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Left three");
  await expect.poll(() => docOf(page, id), SAVED).toContain("Left three");
  const doc = await stored(page, id);
  const fresh = Object.values(doc).find((b) => b && typeof b === "object" && "value" in b && b.value[0]?.children[0]?.text === "Left three");
  if (!fresh || !("id" in fresh)) throw new Error("the new line is not stored");
  expect(doc.__rowLayout?.blocks[fresh.id]).toEqual({ groupId: "cg-test01", columnIndex: 0, orderInColumn: 2 });
  expect(doc.__rowLayout?.blocks.b).toEqual({ groupId: "cg-test01", columnIndex: 1, orderInColumn: 0 });
  // The new block sits right after the line it was made from, as a line made in a column does.
  expect(fresh.meta.order).toBeGreaterThan(doc.a2?.meta.order ?? 0);
  expect(fresh.meta.order).toBeLessThan(doc.b?.meta.order ?? 0);

  await page.goto(`/i/${id}`);
  const left = page.locator('[data-column-group="cg-test01"][data-column-index="0"]');
  await expect(left).toContainText("Left three", { timeout: TIMEOUTS.navigation });
  await expect(page.locator('[data-column-group="cg-test01"][data-column-index="1"]')).toContainText("Right one");
});

test("emptying a column's only line and pressing Backspace removes the column, and the group of one column goes", async ({ page }) => {
  const id = await openNext(page, columnsDoc());
  await blockAt(page, "b").click();
  await page.keyboard.press("End");
  for (let i = 0; i < "Right one".length + 1; i++) await page.keyboard.press("Backspace");
  await expect(blockAt(page, "b")).toHaveCount(0);
  await expect(page.locator("[data-column-group-container]")).toHaveCount(0);
  await expect.poll(async () => JSON.stringify(Object.keys(await stored(page, id)).sort()), SAVED).toBe(JSON.stringify(["a", "a2", "end", "top"]));
  // The left column's blocks are full width again.
  const [a, end] = await Promise.all([blockAt(page, "a").boundingBox(), blockAt(page, "end").boundingBox()]);
  expect(Math.abs((a?.width ?? 0) - (end?.width ?? 0))).toBeLessThan(2);
});

test("the caret crosses columns: Right from the end of the left column goes to the right one, Down leaves the group", async ({ page }) => {
  await openNext(page, columnsDoc());
  await blockAt(page, "a2").click();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("X");
  await expect(blockAt(page, "b")).toHaveText("XRight one");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("Y");
  await expect(blockAt(page, "end")).toContainText("Y");
});

test("a selection across columns is typed over as one range", async ({ page }) => {
  await openNext(page, columnsDoc());
  await blockAt(page, "a2").click();
  await expect(page.getByRole("textbox", { name: "Page content" })).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.down("Shift");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.up("Shift");
  await page.keyboard.type("Z");
  await expect(blockAt(page, "a2")).toHaveText("Zight one");
  await expect(blockAt(page, "b")).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("columns stay side by side", async ({ page }) => {
    await openNext(page, columnsDoc());
    const [a, b] = await Promise.all([blockAt(page, "a").boundingBox(), blockAt(page, "b").boundingBox()]);
    if (!a || !b) throw new Error("a block is not drawn");
    expect(b.x).toBeGreaterThan(a.x + a.width);
    expect(Math.abs(b.y - a.y)).toBeLessThan(2);
    // The resize handle is the only chrome a phone has on columns: it takes a touch drag.
    await expect(page.locator("[data-column-resize-handle]")).toBeVisible();
  });
});

test.describe("drag and drop", () => {
  test("a block dropped beside another makes two columns; dragged out below the page, it leaves them", async ({ page }) => {
    const id = await openNext(page, { top: block("top", 0, "First"), a: block("a", 1, "Second"), b: block("b", 2, "Third"), end: block("end", 3, "Fourth") });
    await dragTo(page, "end", (box) => ({ x: box.x + box.width + 20, y: box.y + box.height / 2 }), "a");
    await expect(page.locator("[data-column-group-container]")).toHaveCount(1);
    await expect.poll(async () => (await stored(page, id)).__rowLayout?.blocks.end?.columnIndex, SAVED).toBe(1);
    const layout = (await stored(page, id)).__rowLayout;
    const groupId = layout?.blocks.a?.groupId ?? "";
    expect(groupId).toMatch(/^cg-[a-z0-9]{1,6}$/);
    expect(layout).toEqual({ blocks: { a: { groupId, columnIndex: 0, orderInColumn: 0 }, end: { groupId, columnIndex: 1, orderInColumn: 0 } }, groups: { [groupId]: { columnCount: 2, columnWidths: [0.5, 0.5] } } });
    // The block moved next to its target in the page.
    expect(await order(page, id)).toEqual(["top", "a", "end", "b"]);

    await dragTo(page, "end", (box) => ({ x: box.x + 40, y: box.y + box.height + 4 }), "b", "line");
    await expect(page.locator("[data-column-group-container]")).toHaveCount(0);
    await expect.poll(async () => (await stored(page, id)).__rowLayout ?? null, SAVED).toBeNull();
    expect(await order(page, id)).toEqual(["top", "a", "b", "end"]);
  });

  test("a block dropped into a column stacks there, and a fifth column is refused", async ({ page }) => {
    const id = await openNext(page, columnsDoc());
    await dragTo(page, "top", (box) => ({ x: box.x + box.width / 2, y: box.y + box.height - 3 }), "b");
    await expect(page.locator('[data-column-group="cg-test01"][data-column-index="1"] [data-yoopta-block-id]')).toHaveCount(2);
    await expect.poll(async () => (await stored(page, id)).__rowLayout?.blocks.top, SAVED).toEqual({ groupId: "cg-test01", columnIndex: 1, orderInColumn: 1 });

    // Two more columns beside the right one make four; a fifth shows a refused mark and changes nothing.
    await dragTo(page, "end", (box) => ({ x: box.x + box.width + 20, y: box.y + box.height / 2 }), "b");
    await expect.poll(async () => (await stored(page, id)).__rowLayout?.groups["cg-test01"]?.columnCount, SAVED).toBe(3);
    // (A block of the same group dropped beside it changes nothing; new lines are taken.)
    const fourth = await createLine(page);
    await page.keyboard.type("Fourth column");
    await dragTo(page, fourth, (box) => ({ x: box.x + box.width + 20, y: box.y + box.height / 2 }), "b");
    await expect.poll(async () => (await stored(page, id)).__rowLayout?.groups["cg-test01"], SAVED).toEqual({ columnCount: 4, columnWidths: [0.25, 0.25, 0.25, 0.25] });
    const before = (await stored(page, id)).__rowLayout;
    const extra = await createLine(page);
    await page.keyboard.type("No room");
    await blockAt(page, extra).hover();
    const grip = page.getByRole("button", { name: "Drag to reorder" });
    const from = await grip.boundingBox();
    const box = await blockAt(page, "b").boundingBox();
    if (!from || !box) throw new Error("no boxes");
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 4, from.y - 30, { steps: 4 });
    await page.mouse.move(box.x + box.width + 20, box.y + box.height / 2, { steps: 8 });
    await expect(page.getByTestId("column-drop-mark")).toHaveAttribute("data-blocked", "true");
    await page.mouse.up();
    await expect.poll(() => docOf(page, id), SAVED).toContain("No room");
    expect((await stored(page, id)).__rowLayout).toEqual(before);
  });

  test("a column's resize handle sets the stored widths", async ({ page }) => {
    const id = await openNext(page, columnsDoc());
    const handle = page.locator("[data-column-resize-handle] > div");
    const box = await handle.boundingBox();
    const group = await page.locator('[data-column-group-container="cg-test01"]').boundingBox();
    if (!box || !group) throw new Error("no boxes");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + group.width * 0.2, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await stored(page, id)).__rowLayout?.groups["cg-test01"]?.columnWidths[0] ?? 0, SAVED).toBeGreaterThan(0.65);
    const widths = (await stored(page, id)).__rowLayout?.groups["cg-test01"]?.columnWidths ?? [];
    expect((widths[0] ?? 0) + (widths[1] ?? 0)).toBeCloseTo(1, 3);
    const [a, b] = await Promise.all([blockAt(page, "a").boundingBox(), blockAt(page, "b").boundingBox()]);
    expect((a?.width ?? 0) / (b?.width ?? 1)).toBeGreaterThan(2);
  });
});

test.describe("slash menu", () => {
  test('"Columns" makes two paragraphs side by side in an empty line, and is not offered inside a column', async ({ page }) => {
    const id = await openNext(page, { top: block("top", 0, "Above") });
    await tapTrailing(page);
    await page.keyboard.type("/cols");
    await expect(menuOf(page).getByRole("option", { selected: true })).toContainText("Columns");
    await page.keyboard.press("Enter");
    const group = page.locator("[data-column-group-container]");
    await expect(group.locator('[data-column-index="0"]')).toHaveText("Column 1");
    await expect(group.locator('[data-column-index="1"]')).toHaveText("Column 2");
    // The caret is at the start of the first.
    await page.keyboard.type("A ");
    await expect(group.locator('[data-column-index="0"]')).toHaveText("A Column 1");
    await expect.poll(async () => Object.keys((await stored(page, id)).__rowLayout?.blocks ?? {}).length, SAVED).toBe(2);
    expect((await order(page, id)).length).toBe(3);

    // Inside a column the menu opens without it.
    await group.locator('[data-column-index="1"] [data-yoopta-block-id]').click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/col");
    await expect(menuOf(page)).toBeVisible();
    await expect(menuOf(page).getByRole("option", { name: /^Columns/ })).toHaveCount(0);
  });
});

test.describe("a toggle moves with what is inside it", () => {
  const toggleDoc = () => ({
    T: { ...block("T", 0, "Fold"), type: "Toggle", value: [{ id: "T-e", type: "toggle", children: [{ text: "Fold" }], props: { nodeType: "block" } }] },
    t1: { ...block("t1", 1, "Inside"), meta: { order: 1, depth: 1 } },
    p: block("p", 2, "Plain"),
    end: block("end", 3, "Last"),
  });
  const depths = async (page: Page, id: string) =>
    Object.fromEntries(Object.values(await stored(page, id)).filter(isBlock).map((b) => [b.id, (b.meta as { depth?: number }).depth ?? 0]));

  test("Ctrl+Shift+Down and a drag beside a block take the toggle's body along, its depth kept", async ({ page }) => {
    const id = await openNext(page, toggleDoc());
    await blockAt(page, "T").getByText("Fold").click();
    await page.keyboard.press("End");
    await page.keyboard.press("Control+Shift+ArrowDown");
    await expect.poll(() => order(page, id), SAVED).toEqual(["p", "T", "t1", "end"]);
    expect(await depths(page, id)).toEqual({ p: 0, T: 0, t1: 1, end: 0 });

    // Dropped left of "Plain" (sideways out of the grip's lane): the toggle and its body make the left column, in order, the body
    // still inside the toggle.
    await dragTo(page, "T", (box) => ({ x: box.x - 44, y: box.y + box.height / 2 }), "p");
    await expect.poll(async () => (await stored(page, id)).__rowLayout?.blocks.t1?.columnIndex, SAVED).toBe(0);
    const layout = (await stored(page, id)).__rowLayout;
    const groupId = layout?.blocks.p?.groupId ?? "";
    expect(layout?.blocks).toEqual({
      T: { groupId, columnIndex: 0, orderInColumn: 0 },
      t1: { groupId, columnIndex: 0, orderInColumn: 1 },
      p: { groupId, columnIndex: 1, orderInColumn: 0 },
    });
    expect(await order(page, id)).toEqual(["T", "t1", "p", "end"]);
    expect(await depths(page, id)).toEqual({ p: 0, T: 0, t1: 1, end: 0 });
  });
});
