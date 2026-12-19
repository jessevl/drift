/**
 * @file page-editor-gaps.spec.ts
 * @description The page editor in the corner cases of text and chrome: Enter over a selection across
 * blocks removes it and splits nothing; undo keeps the caret in the page, Ctrl+Y redoes, a browser's own `historyUndo` input
 * undoes one step, and the focus stays in the editable (so Cmd/Ctrl+Z never reaches the toast undo); a phone keyboard's Enter
 * sent only as an input goes the way of the key (the `#` list takes it) and makes a line break or a split otherwise; keys typed
 * fast after Home and the arrows act where the caret is, and Enter right after Shift+Arrows takes the whole stretch (without the
 * selection read fresh before the key, ui/PageChrome, it split one letter short: slate-react's selection sync lags); Ctrl+Shift+End / Home select to the page's
 * edge with a divider in it tinted; Cmd/Ctrl+Enter checks a to-do; the "Type / for blocks" hint on an empty line; ArrowDown in the
 * title moves into the body.
 */
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem, docOf, expectCaretInBlock, recordOf, uniqueToken } from "./page-helpers";

test.setTimeout(90_000);

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

const line = (id: string, order: number, type: string, element: string, text: string, props: Record<string, unknown> = {}) => ({
  id,
  type,
  meta: { order, depth: 0 },
  value: [{ id: `${id}-e`, type: element, children: [{ text }], props: { nodeType: "block", ...props } }],
});
const para = (id: string, order: number, text: string) => line(id, order, "Paragraph", "paragraph", text);
const divider = (id: string, order: number) => ({ id, type: "Divider", meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: "divider", children: [{ text: "" }], props: { nodeType: "void", theme: "solid", color: "#EFEFEE" } }] });
const docOfBlocks = (...blocks: Array<{ id: string }>) => Object.fromEntries(blocks.map((b) => [b.id, b]));

async function openNext(page: Page, name: string, doc?: Record<string, unknown>): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `${name} ${token}.dpage`, ...(doc ? { doc } : {}) });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  return id;
}

const editor = (page: Page) => page.getByTestId("page-editor");
const blockTexts = (page: Page) => editor(page).locator("[data-yoopta-block-id]").allInnerTexts();
const clean = (texts: string[]) => texts.map((text) => text.replace(/\uFEFF/g, "").trim());

/** Puts the caret at `offset` in the text of the block `id` (a DOM selection, as a click would). */
async function caretIn(page: Page, id: string, offset: number): Promise<void> {
  await editor(page).locator(`[data-yoopta-block-id="${id}"]`).click();
  await page.evaluate(
    ({ id, offset }) => {
      const block = document.querySelector(`[data-yoopta-block-id="${id}"]`);
      const text = block?.querySelector("[data-slate-string]")?.firstChild;
      if (!text) throw new Error("no text");
      window.getSelection()?.collapse(text, offset);
    },
    { id, offset },
  );
  await expectCaretInBlock(page);
}

/** Sends a `beforeinput` of `inputType` to the editable, as a phone keyboard or the browser's Edit menu does, with no key. */
async function input(page: Page, inputType: string): Promise<void> {
  await page.evaluate((type) => {
    const editable = document.querySelector('[data-testid="page-editor"]');
    editable?.dispatchEvent(new InputEvent("beforeinput", { inputType: type, bubbles: true, cancelable: true }));
  }, inputType);
}

test.describe("Enter over a selection", () => {
  test("across blocks removes it and splits nothing (Drift); the next key lands at the join", async ({ page }) => {
    await openNext(page, "Enter range", docOfBlocks(para("a", 0, "alpha one"), para("b", 1, "beta two"), para("c", 2, "gamma three")));
    await caretIn(page, "a", 5);
    await page.keyboard.down("Shift");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("End");
    await page.keyboard.up("Shift");
    await page.keyboard.press("Enter");
    await page.keyboard.type("X");
    expect(clean(await blockTexts(page))).toEqual(["alphaX"]);
  });

  test("inside one block removes it, then splits there", async ({ page }) => {
    await openNext(page, "Enter inside", docOfBlocks(para("a", 0, "keep this part")));
    await caretIn(page, "a", 4);
    await page.keyboard.down("Shift");
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
    await page.keyboard.up("Shift");
    await page.keyboard.press("Enter");
    expect(clean(await blockTexts(page))).toEqual(["keep", "part"]);
  });
});

test.describe("undo and redo", () => {
  test("undo of a split keeps the caret in the page at the line's end; Ctrl+Y and Ctrl+Shift+Z redo", async ({ page }) => {
    await openNext(page, "Undo");
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("First", { delay: 15 });
    await page.keyboard.press("Enter");
    await page.keyboard.press("Control+z");
    await expect(editor(page)).toBeFocused();
    await page.keyboard.type("X");
    expect(clean(await blockTexts(page))).toEqual(["FirstX"]);
    // Typing at the same place after an undo joins the step before it (slate-history): one undo takes "FirstX".
    await page.keyboard.press("Control+z");
    expect(clean(await blockTexts(page))).toEqual([""]);
    await page.keyboard.press("Control+y");
    expect(clean(await blockTexts(page))).toEqual(["FirstX"]);
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+Shift+z");
    expect(clean(await blockTexts(page))).toEqual(["FirstX"]);
    await expect(editor(page)).toBeFocused();
  });

  test("the browser's own historyUndo and historyRedo (Safari's Edit menu) undo and redo one step", async ({ page }) => {
    await openNext(page, "History input");
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("one", { delay: 15 });
    await page.keyboard.press("Enter");
    await page.keyboard.type("two", { delay: 15 });
    await input(page, "historyUndo");
    await expect.poll(async () => clean(await blockTexts(page)).join("|")).toBe("one|");
    await input(page, "historyRedo");
    await expect.poll(async () => clean(await blockTexts(page)).join("|")).toBe("one|two");
  });

  test("the focus stays in the editable with blocks selected and on a divider, so Cmd/Ctrl+Z stays the page's", async ({ page }) => {
    await openNext(page, "Own undo", docOfBlocks(para("a", 0, "text above"), divider("d", 1), para("b", 2, "text below")));
    const inEditable = () => page.evaluate(() => document.activeElement?.closest('[contenteditable="true"]')?.getAttribute("data-testid") ?? null);
    await caretIn(page, "b", 0);
    await page.keyboard.press("Backspace");
    await expect(editor(page).locator('[data-yoopta-block-id="d"] .outline')).toHaveCount(1);
    expect(await inEditable()).toBe("page-editor");
    await page.keyboard.press("Escape");
    await expect(editor(page).locator("[data-block-selected]")).not.toHaveCount(0);
    expect(await inEditable()).toBe("page-editor");
  });
});

test.describe("a phone keyboard's Enter sent only as an input", () => {
  test("splits the line, and insertLineBreak breaks it inside the block", async ({ page }) => {
    await openNext(page, "Soft enter", docOfBlocks(para("a", 0, "HelloWorld")));
    await caretIn(page, "a", 5);
    await input(page, "insertParagraph");
    await expect.poll(async () => clean(await blockTexts(page))).toEqual(["Hello", "World"]);
    await input(page, "insertLineBreak");
    await page.keyboard.type("x");
    await expect.poll(async () => (await blockTexts(page)).length).toBe(2);
    expect((await blockTexts(page))[1]).toContain("\nxWorld");
  });

  test("goes to the open # list as the Enter key does, and splits nothing", async ({ page }) => {
    const id = await openNext(page, "Soft tag");
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type(`note #sk${token.slice(-6)}`, { delay: 15 });
    const picker = page.getByTestId("inline-tag-picker");
    await expect(picker.getByRole("option", { name: /Create/ })).toBeVisible();
    await input(page, "insertParagraph");
    await expect(picker).toHaveCount(0);
    expect(clean(await blockTexts(page))).toEqual(["note"]);
    await expect.poll(async () => JSON.stringify((await recordOf(page, id, "tags")).tags), { timeout: 15_000 }).toContain(`sk${token.slice(-6)}`);
  });
});

test.describe("keys typed fast act where the caret is", () => {
  test("Home, ArrowRight x5, Enter at once split HelloWorld after Hello; Shift+ArrowLeft x3 and Backspace take three letters", async ({ page }) => {
    await openNext(page, "Fast keys", docOfBlocks(para("a", 0, "HelloWorld")));
    await caretIn(page, "a", 10);
    await page.keyboard.press("Home");
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    expect(clean(await blockTexts(page))).toEqual(["Hello", "World"]);
    await page.keyboard.press("End");
    await page.keyboard.down("Shift");
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
    await page.keyboard.up("Shift");
    await page.keyboard.press("Backspace");
    expect(clean(await blockTexts(page))).toEqual(["Hello", "Wo"]);
  });
});

test.describe("selecting to the page's edge", () => {
  test("Ctrl+Shift+End selects to the end with the divider tinted, Backspace removes it all; Ctrl+Shift+Home to the start", async ({ page }) => {
    await openNext(page, "Select edge", docOfBlocks(para("a", 0, "start here"), divider("d", 1), para("b", 2, "the end")));
    await caretIn(page, "a", 5);
    await page.keyboard.press("Control+Shift+End");
    await expect(editor(page).locator('[data-yoopta-block-id="d"] [data-range-whole="true"]')).toHaveCount(1);
    expect(await page.evaluate(() => window.getSelection()?.toString() ?? "")).toContain("the end");
    await page.keyboard.press("Backspace");
    expect(clean(await blockTexts(page))).toEqual(["start"]);
    await expect(editor(page).locator("[data-range-whole]")).toHaveCount(0);
    await page.keyboard.press("Control+z");
    await caretIn(page, "b", 3);
    await page.keyboard.press("Control+Shift+Home");
    await page.keyboard.type("Z");
    expect(clean(await blockTexts(page))).toEqual(["Z end"]);
  });

  test("Cmd+Shift+Down selects to the end rather than moving the block on a Mac", async ({ page }) => {
    await openNext(page, "Select edge mac", docOfBlocks(para("a", 0, "first"), para("b", 1, "second")));
    await caretIn(page, "a", 0);
    await page.keyboard.press("Meta+Shift+ArrowDown");
    expect(await page.evaluate(() => window.getSelection()?.toString().replace(/\s+/g, " ").trim() ?? "")).toBe("first second");
    expect(clean(await blockTexts(page))).toEqual(["first", "second"]);
  });
});

test("Cmd/Ctrl+Enter checks and unchecks the to-do at the caret, and the page saves it", async ({ page }) => {
  const id = await openNext(page, "Todo key", docOfBlocks(line("t", 0, "TodoList", "todo-list", "buy milk", { checked: false })));
  await caretIn(page, "t", 3);
  await page.keyboard.press("Control+Enter");
  await expect(editor(page).getByRole("button", { name: "Mark as unchecked" })).toBeVisible();
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain('"checked":true');
  await page.keyboard.press("Control+Enter");
  await expect(editor(page).getByRole("button", { name: "Mark as checked" })).toBeVisible();
  expect(clean(await blockTexts(page))).toEqual(["buy milk"]);
});

test.describe("the empty line's hint", () => {
  const hints = (page: Page) => page.getByTestId("page-editor-surface").locator("[data-placeholder]");

  test("shows on a new page before the caret is in it, on the caret's empty line, and goes once it has text", async ({ page }) => {
    await openNext(page, "Hint", docOfBlocks(para("a", 0, "")));
    await expect(hints(page)).toHaveCount(1);
    await expect(hints(page)).toHaveAttribute("data-placeholder", "Type / for blocks, @ to link");
    await editor(page).locator('[data-yoopta-block-id="a"]').click();
    await expectCaretInBlock(page);
    await page.keyboard.type("text");
    await expect(hints(page)).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(hints(page)).toHaveCount(1);
    await expect(editor(page).locator("[data-yoopta-block-id]").nth(1).locator("[data-placeholder]")).toHaveCount(1);
    await page.keyboard.press("ArrowUp");
    await expect(hints(page)).toHaveCount(0);
  });

  test("ArrowDown in the title moves into the body, with the hint on the empty first line", async ({ page }) => {
    await openNext(page, "Title down");
    await page.getByLabel("Page title").click();
    await page.keyboard.press("ArrowDown");
    await expectCaretInBlock(page);
    await expect(editor(page)).toBeFocused();
    await expect(hints(page)).toHaveCount(1);
    await page.keyboard.type("Body");
    expect(clean(await blockTexts(page))).toEqual(["Body"]);
  });
});
