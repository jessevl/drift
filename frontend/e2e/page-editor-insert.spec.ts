/**
 * @file page-editor-insert.spec.ts
 * @description How blocks are inserted, changed and moved in the page editor on the desktop: the slash
 * menu (aliases, fuzzy match, recent blocks, typing speed, placement at the caret, closing rules), the "+" and grip beside a block
 * and the block menu, Ctrl+Shift+Up/Down, drag and drop by the grip, and whole-block selection (Escape, a margin drag, Ctrl+A
 * twice) with its keys.
 */
import { expect, test, type Page } from "@playwright/test";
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

const SAVED = { timeout: 15_000 };

type Stored = Record<string, { id: string; type: string; meta: { order: number; depth: number }; value: Array<{ children?: Array<{ text?: string }> }> }>;

const block = (id: string, type: string, order: number, text: string) => ({
  id,
  type,
  meta: { order, depth: 0 },
  value: [{ id: `${id}-e`, type: type === "HeadingTwo" ? "heading-two" : "paragraph", children: [{ text }], props: { nodeType: "block" } }],
});

/** A page of paragraphs `a`, `b`, `c`, ... with the given texts. */
const lines = (...texts: string[]) => Object.fromEntries(texts.map((text, i) => [String.fromCharCode(97 + i), block(String.fromCharCode(97 + i), "Paragraph", i, text)]));

/** Makes a page through the API and opens it. */
async function openNext(page: Page, doc: Record<string, unknown> = {}): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Insert ${token}.dpage`, doc });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  return id;
}

/** The stored blocks in order, as [type, text]. */
async function stored(page: Page, id: string): Promise<Array<[string, string]>> {
  const raw = await docOf(page, id);
  const blocks = raw ? (JSON.parse(raw) as Stored | null) : null;
  return Object.values(blocks ?? {})
    .sort((x, y) => x.meta.order - y.meta.order)
    .map((b) => [b.type, b.value.flatMap((node) => node.children ?? []).map((leaf) => leaf.text ?? "").join("")]);
}

/** The stored block ids in order. */
async function storedIds(page: Page, id: string): Promise<string[]> {
  const raw = await docOf(page, id);
  const blocks = raw ? (JSON.parse(raw) as Stored | null) : null;
  return Object.values(blocks ?? {})
    .sort((x, y) => x.meta.order - y.meta.order)
    .map((b) => b.id);
}

const texts = async (page: Page, id: string) => (await stored(page, id)).map(([, text]) => text);
const menuOf = (page: Page) => page.getByRole("listbox", { name: "Insert a block" });
const blockEl = (page: Page, id: string) => page.locator(`[data-testid="page-editor"] [data-yoopta-block-id="${id}"]`);

const pageText = (page: Page) => page.getByRole("textbox", { name: "Page content" });

/**
 * A click on the click area under the page. Slate moves the focus to the page a task later (ReactEditor.focus waits for the
 * click's own change to flush), so the test waits for it as a person's first key would.
 */
async function tapTrailing(page: Page): Promise<void> {
  await page.getByTestId("page-editor-trailing-space").click();
  await expect(pageText(page)).toBeFocused();
}

/** The caret at the end of block `id`. */
async function caretEnd(page: Page, id: string): Promise<void> {
  await blockEl(page, id).click();
  await page.keyboard.press("End");
}

test.describe("slash menu", () => {
  test("is one list that finds blocks by alias, inserts the highlighted one and remembers it under Recent", async ({ page }) => {
    const id = await openNext(page);
    await tapTrailing(page);
    await page.keyboard.type("/");
    const menu = menuOf(page);
    await expect(menu).toBeVisible();
    await expect(page.getByTestId("slash-preview")).toHaveCount(0);
    // Groups are labelled while nothing is typed.
    await expect(menu.getByText("Lists", { exact: true })).toBeVisible();

    // "h2" is an alias: Heading 2 ranks first; the hint line shows while filtering.
    await page.keyboard.type("h2");
    await expect(menu.getByRole("option", { selected: true })).toContainText("Heading 2");
    await expect(menu.getByTestId("slash-hint").first()).toBeVisible();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");

    await page.keyboard.type("tod");
    await expect(menu.getByRole("option", { selected: true })).toContainText("To-do list");
    await expect(menu.getByTestId("slash-hint").first()).toContainText("Track tasks with checkboxes");
    await page.keyboard.press("Enter");
    await expect(menu).toHaveCount(0);
    await page.keyboard.type("milk");
    await expect.poll(() => stored(page, id), SAVED).toEqual([["TodoList", "milk"]]);

    // The next menu lists the block just used first, under Recent.
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/");
    await expect(menu.getByText("Recent", { exact: true })).toBeVisible();
    await expect(menu.getByRole("option").first()).toContainText("To-do list");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  });

  for (const delay of [0, 15, 40]) {
    test(`"/h1" and Enter at ${delay} ms per key make a heading, with no "/h1" left`, async ({ page }) => {
      const id = await openNext(page);
      await tapTrailing(page);
      await page.keyboard.type("/h1", { delay });
      await page.keyboard.press("Enter");
      await page.keyboard.type("Title", { delay });
      await expect(page.getByRole("heading", { level: 1, name: "Title" })).toBeVisible();
      await expect.poll(() => stored(page, id), SAVED).toEqual([["HeadingOne", "Title"]]);
    });
  }

  test("arrows move the highlight and wrap; a click inserts; Escape closes and keeps the text", async ({ page }) => {
    const id = await openNext(page);
    await tapTrailing(page);
    await page.keyboard.type("/");
    const menu = menuOf(page);
    const options = menu.getByRole("option");
    await expect(options.first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowUp");
    await expect(options.last()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await expect(options.first()).toHaveAttribute("aria-selected", "true");

    await page.keyboard.type("quote");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect.poll(() => stored(page, id), SAVED).toEqual([["Paragraph", "/quote"]]);

    // A "/" after a space opens it again; a click on a row inserts that block under the line with text.
    await page.keyboard.type(" /");
    await menu.getByRole("option", { name: /Bulleted list/ }).click();
    await page.keyboard.type("item");
    await expect.poll(() => stored(page, id), SAVED).toEqual([["Paragraph", "/quote "], ["BulletedList", "item"]]);
  });

  test("does not open inside a word, closes when the slash is deleted or the caret leaves", async ({ page }) => {
    await openNext(page, lines("first", "second"));
    await caretEnd(page, "a");
    await page.keyboard.type("and/or");
    await expect(menuOf(page)).toHaveCount(0);
    await page.keyboard.type(" /");
    await expect(menuOf(page)).toBeVisible();
    await page.keyboard.press("Backspace");
    await expect(menuOf(page)).toHaveCount(0);
    await page.keyboard.type("/");
    await expect(menuOf(page)).toBeVisible();
    await blockEl(page, "b").click();
    await expect(menuOf(page)).toHaveCount(0);
  });

  test("a divider takes the empty line's place and the caret goes to a line under it", async ({ page }) => {
    const id = await openNext(page, lines("above"));
    await caretEnd(page, "a");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/hr");
    await page.keyboard.press("Enter");
    await page.keyboard.type("below");
    await expect.poll(() => stored(page, id), SAVED).toEqual([["Paragraph", "above"], ["Divider", ""], ["Paragraph", "below"]]);
  });

  test("the trailing click area makes a block with a working slash menu", async ({ page }) => {
    await openNext(page, lines("text"));
    await tapTrailing(page);
    await page.keyboard.type("/");
    await expect(menuOf(page).getByText("Bulleted list")).toBeVisible();
  });

  test("opens at the caret, below it near the top and above it near the bottom", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openNext(page);
    const menu = menuOf(page);
    await tapTrailing(page);
    await page.keyboard.type("/");
    await expect(menu).toBeVisible();
    const caretBox = () =>
      page.evaluate(() => {
        const range = window.getSelection()?.getRangeAt(0).getBoundingClientRect();
        return range ? { x: range.x, y: range.y, bottom: range.bottom } : null;
      });
    const caret = await caretBox();
    const near = await menu.boundingBox();
    if (!caret || !near) throw new Error("no caret or menu");
    expect(Math.abs(near.x - caret.x)).toBeLessThan(40);
    expect(near.y).toBeGreaterThanOrEqual(caret.bottom - 4);
    expect(near.y - caret.bottom).toBeLessThan(40);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Backspace");
    for (let i = 0; i < 30; i++) await page.keyboard.press("Enter");
    await page.keyboard.type("/");
    await expect(menu).toBeVisible();
    // Placed once the caret has stopped moving (the page scrolls it into view).
    await expect.poll(async () => {
      const c = await caretBox();
      const m = await menu.boundingBox();
      return c && m ? m.y + m.height <= c.y + 4 : false;
    }).toBe(true);
    const far = await menu.boundingBox();
    expect(far && far.y >= 0).toBe(true);
  });
});

test.describe("moving blocks", () => {
  test("Ctrl+Shift+Up/Down moves the current block; Ctrl+Z puts it back; ids are kept", async ({ page }) => {
    const id = await openNext(page, lines("one", "two", "three"));
    await caretEnd(page, "c");
    await page.keyboard.press("Control+Shift+ArrowUp");
    await expect.poll(() => texts(page, id), SAVED).toEqual(["one", "three", "two"]);
    await page.keyboard.press("Control+Shift+ArrowUp");
    await expect.poll(() => texts(page, id), SAVED).toEqual(["three", "one", "two"]);
    await page.keyboard.press("Control+Shift+ArrowDown");
    await expect.poll(() => texts(page, id), SAVED).toEqual(["one", "three", "two"]);
    // The caret moved with the block: typing lands in it.
    await page.keyboard.type("!");
    await expect.poll(() => texts(page, id), SAVED).toEqual(["one", "three!", "two"]);
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await expect.poll(() => texts(page, id), SAVED).toEqual(["three", "one", "two"]);
    expect(await storedIds(page, id)).toEqual(["c", "a", "b"]);
  });

  test("dragging the grip moves the block to the drop line; one Ctrl+Z puts it back", async ({ page }) => {
    const id = await openNext(page, lines("one", "two", "three", "four"));
    await blockEl(page, "a").hover();
    const grip = page.getByRole("button", { name: "Drag to reorder" });
    await expect(grip).toBeVisible();
    const from = await grip.boundingBox();
    const target = await blockEl(page, "c").boundingBox();
    if (!from || !target) throw new Error("no boxes");
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 4, from.y + 30, { steps: 4 });
    await page.mouse.move(from.x + 4, target.y + target.height - 2, { steps: 6 });
    await expect(page.getByTestId("block-drop-line")).toBeVisible();
    await page.mouse.up();
    await expect(page.getByTestId("block-drop-line")).toHaveCount(0);
    await expect.poll(() => texts(page, id), SAVED).toEqual(["two", "three", "one", "four"]);
    expect(await storedIds(page, id)).toEqual(["b", "c", "a", "d"]);
    await page.keyboard.press("Control+z");
    await expect.poll(() => texts(page, id), SAVED).toEqual(["one", "two", "three", "four"]);
  });
});

test.describe("block handles and menu", () => {
  test("the + beside a block adds an empty line under it with the caret", async ({ page }) => {
    const id = await openNext(page, lines("one", "two"));
    await blockEl(page, "a").hover();
    await page.getByRole("button", { name: "Add block" }).click();
    await expect(pageText(page)).toBeFocused();
    await page.keyboard.type("between");
    await expect.poll(() => texts(page, id), SAVED).toEqual(["one", "between", "two"]);
  });

  test("the grip's menu turns into, duplicates, moves and deletes, each one Undo step", async ({ page }) => {
    const id = await openNext(page, lines("one", "two", "three"));
    const open = async (blockId: string) => {
      await blockEl(page, blockId).hover();
      await page.getByRole("button", { name: "Drag to reorder" }).click();
      return page.getByRole("menu", { name: "Block actions" });
    };
    let menu = await open("a");
    await expect(menu.getByRole("menuitem", { name: "Copy link to block" })).toBeVisible();
    await menu.getByRole("menuitem", { name: "Turn into" }).click();
    await menu.getByRole("menuitem", { name: "Heading 2" }).click();
    await expect.poll(() => stored(page, id), SAVED).toEqual([["HeadingTwo", "one"], ["Paragraph", "two"], ["Paragraph", "three"]]);
    expect((await storedIds(page, id))[0]).toBe("a");

    menu = await open("b");
    await menu.getByRole("menuitem", { name: "Duplicate" }).click();
    await expect.poll(() => texts(page, id), SAVED).toEqual(["one", "two", "two", "three"]);
    await page.keyboard.press("Control+z");
    await expect.poll(() => texts(page, id), SAVED).toEqual(["one", "two", "three"]);

    menu = await open("c");
    await menu.getByRole("menuitem", { name: "Move up" }).click();
    await expect.poll(() => texts(page, id), SAVED).toEqual(["one", "three", "two"]);

    menu = await open("c");
    await menu.getByRole("menuitem", { name: "Delete" }).click();
    await expect.poll(() => texts(page, id), SAVED).toEqual(["one", "two"]);
    await page.keyboard.press("Control+z");
    await expect.poll(() => texts(page, id), SAVED).toEqual(["one", "three", "two"]);
  });
});

test.describe("block selection", () => {
  test("Escape selects the block at the caret; Shift+Down grows it; Backspace removes them in one Undo step", async ({ page }) => {
    const id = await openNext(page, lines("one", "two", "three", "four"));
    await caretEnd(page, "b");
    await page.keyboard.press("Escape");
    await expect(blockEl(page, "b")).toHaveAttribute("data-block-selected", "true");
    await page.keyboard.press("Shift+ArrowDown");
    await expect(blockEl(page, "c")).toHaveAttribute("data-block-selected", "true");
    await page.keyboard.press("Backspace");
    await expect.poll(() => texts(page, id), SAVED).toEqual(["one", "four"]);
    // The caret is at the end of the block above.
    await page.keyboard.type("!");
    await expect.poll(() => texts(page, id), SAVED).toEqual(["one!", "four"]);
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await expect.poll(() => texts(page, id), SAVED).toEqual(["one", "two", "three", "four"]);
  });

  test("a letter typed over selected blocks replaces them; Ctrl+Shift+Down moves a selection; Escape ends it", async ({ page }) => {
    const id = await openNext(page, lines("one", "two", "three", "four"));
    await caretEnd(page, "a");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Control+Shift+ArrowDown");
    await expect.poll(() => texts(page, id), SAVED).toEqual(["three", "one", "two", "four"]);
    await expect(blockEl(page, "a")).toHaveAttribute("data-block-selected", "true");
    await expect(blockEl(page, "b")).toHaveAttribute("data-block-selected", "true");
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-block-selected]")).toHaveCount(0);

    await caretEnd(page, "d");
    await page.keyboard.press("Escape");
    await page.keyboard.type("Xy");
    await expect.poll(() => texts(page, id), SAVED).toEqual(["three", "one", "two", "Xy"]);
  });

  test("a drag in the margin selects the blocks it reaches; Ctrl+A twice selects all; Delete leaves one empty line", async ({ page }) => {
    const id = await openNext(page, lines("one", "two", "three", "four"));
    const first = await blockEl(page, "b").boundingBox();
    const last = await blockEl(page, "c").boundingBox();
    if (!first || !last) throw new Error("no boxes");
    await page.mouse.move(first.x + first.width + 30, first.y + 4);
    await page.mouse.down();
    await page.mouse.move(first.x + first.width + 20, last.y + 6, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator("[data-block-selected]")).toHaveCount(2);
    await expect(blockEl(page, "b")).toHaveAttribute("data-block-selected", "true");
    await expect(blockEl(page, "c")).toHaveAttribute("data-block-selected", "true");

    await caretEnd(page, "a");
    await expect(page.locator("[data-block-selected]")).toHaveCount(0);
    await page.keyboard.press("Control+a");
    await expect(page.locator("[data-block-selected]")).toHaveCount(0);
    await page.keyboard.press("Control+a");
    await expect(page.locator("[data-block-selected]")).toHaveCount(4);
    await page.keyboard.press("Delete");
    await expect.poll(() => stored(page, id), SAVED).toEqual([["Paragraph", ""]]);
  });

  test("cut selected blocks and paste them back", async ({ page }) => {
    const id = await openNext(page, lines("one", "two", "three"));
    await caretEnd(page, "b");
    await page.keyboard.press("Escape");
    const cut = await page.evaluate(() => {
      const data = new DataTransfer();
      document.activeElement?.dispatchEvent(new ClipboardEvent("cut", { clipboardData: data, bubbles: true, cancelable: true }));
      return { types: [...data.types], text: data.getData("text/plain"), fragment: data.getData("application/x-slate-fragment") };
    });
    expect(cut.types).toContain("application/x-slate-fragment");
    expect(cut.text).toContain("two");
    await expect.poll(() => texts(page, id), SAVED).toEqual(["one", "three"]);
    await caretEnd(page, "c");
    await page.keyboard.press("Escape");
    await page.evaluate((fragment) => {
      const data = new DataTransfer();
      data.setData("application/x-slate-fragment", fragment);
      data.setData("text/plain", "two");
      document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, cut.fragment);
    await expect.poll(() => texts(page, id), SAVED).toEqual(["one", "two"]);
    expect(await storedIds(page, id)).toEqual(["a", "b"]);
  });
});
