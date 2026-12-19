/**
 * @file page-editor-real-pages.spec.ts
 * @description The page editor on real pages: it opens a page in the normal page view, saves what is typed through the page's own
 * save (the text is there after a reload), keeps the stored orders of blocks it did not move, shows an edit from a second browser
 * without moving the first one's caret, publishes its headings to the outline rail, and opens a page with columns editable (page-editor-columns.spec has
 * the rest).
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { DEMO_STATE } from "./ports";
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

// Realtime delivery to another window can take well over the 10 s a quiet machine needs while other work keeps the cores busy.
const LIVE = { timeout: 30_000 };

const block = (id: string, type: string, order: number, text: string) => ({
  id,
  type,
  meta: { order, depth: 0 },
  value: [{ id: `${id}-e`, type: type === "HeadingTwo" ? "heading-two" : "paragraph", children: [{ text }], props: { nodeType: "block" } }],
});

const editorOf = (page: Page) => page.getByTestId("page-editor");

/** Makes a page through the API and opens it. */
async function openNext(page: Page, doc: Record<string, unknown>): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Next ${token}.dpage`, doc });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  return id;
}

/** A second browser (its own context, so its own device store) on the same page, switch on. */
async function secondOnPage(browser: Browser, baseURL: string | undefined, id: string): Promise<Page> {
  const context = await browser.newContext({ storageState: DEMO_STATE, baseURL });
  const other = await context.newPage();
  await other.goto(`/i/${id}`);
  await expect(other.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  return other;
}

/** The caret as the block it is in and the text after it there. */
async function caretOf(page: Page): Promise<[string, string]> {
  return page.evaluate(() => {
    const selection = window.getSelection();
    const node = selection?.anchorNode;
    const element = node instanceof Element ? node : node?.parentElement;
    const block = element?.closest<HTMLElement>("[data-yoopta-block-id]");
    if (!selection || !node || !block) return ["", ""];
    const range = document.createRange();
    range.setStart(node, selection.anchorOffset);
    range.setEnd(block, block.childNodes.length);
    return [block.dataset.yooptaBlockId ?? "", range.toString().replace(/\uFEFF/g, "")];
  });
}

/** Puts the caret in block `id` before the text `before`. */
async function caretBefore(page: Page, id: string, before: string): Promise<void> {
  await page.locator(`[data-yoopta-block-id="${id}"]`).click();
  await page.keyboard.press("End");
  for (let i = 0; i < before.length; i++) await page.keyboard.press("ArrowLeft");
}

test("a real page opens in the editor; typed text is saved and there after a reload", async ({ page }) => {
  const id = await openNext(page, { a: block("a", "Paragraph", 0, "first"), b: block("b", "Paragraph", 1, "second") });
  await expect(editorOf(page)).toHaveAttribute("aria-label", "Page content");
  await page.locator('[data-yoopta-block-id="a"]').click();
  await page.keyboard.press("End");
  await page.keyboard.type(" line");
  await page.keyboard.press("Enter");
  await page.keyboard.type("new block");
  await expect.poll(() => docOf(page, id), LIVE).toContain("new block");
  const saved = JSON.parse(await docOf(page, id)) as Record<string, { meta: { order: number }; value: Array<{ children: Array<{ text: string }> }> }>;
  expect(saved.a?.value[0]?.children[0]?.text).toBe("first line");

  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(editorOf(page)).toContainText("first line");
  await expect(editorOf(page)).toContainText("new block");
});

test("a save keeps the stored orders of the blocks it did not move", async ({ page }) => {
  const id = await openNext(page, { a: block("a", "Paragraph", 0, "one"), b: block("b", "Paragraph", 4, "two"), c: block("c", "Paragraph", 9, "three") });
  await page.locator('[data-yoopta-block-id="c"]').click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await expect.poll(() => docOf(page, id), LIVE).toContain("three!");
  const saved = JSON.parse(await docOf(page, id)) as Record<string, { meta: { order: number } }>;
  expect([saved.a?.meta.order, saved.b?.meta.order, saved.c?.meta.order]).toEqual([0, 4, 9]);
});

test("an edit from a second browser arrives without moving the first one's caret", async ({ page, browser, baseURL }) => {
  const id = await openNext(page, { a: block("a", "Paragraph", 0, "alpha"), b: block("b", "Paragraph", 1, "bravo charlie") });
  const other = await secondOnPage(browser, baseURL, id);

  await caretBefore(page, "b", "charlie");
  expect(await caretOf(page)).toEqual(["b", "charlie"]);

  // The other browser types in the block above, and in the caret's own block before the caret.
  await other.locator('[data-yoopta-block-id="a"]').click();
  await other.keyboard.press("End");
  await other.keyboard.type(" from B");
  await expect(editorOf(page)).toContainText("alpha from B", LIVE);
  expect(await caretOf(page)).toEqual(["b", "charlie"]);

  await other.locator('[data-yoopta-block-id="b"]').click();
  await other.keyboard.press("Home");
  await other.keyboard.type("well ");
  await expect(editorOf(page)).toContainText("well bravo charlie", LIVE);
  expect(await caretOf(page)).toEqual(["b", "charlie"]);

  // The first browser keeps typing where its caret is, and the other sees it.
  await page.keyboard.type("X");
  await expect(editorOf(other)).toContainText("well bravo Xcharlie", LIVE);
  await other.context().close();
});

test("the outline rail lists the page's headings", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await openNext(page, { h: block("h", "HeadingTwo", 0, "Plans"), p: block("p", "Paragraph", 1, "text") });
  const rail = page.getByRole("navigation", { name: "On this page" });
  await expect(rail).toContainText("Plans");
  await page.locator('[data-yoopta-block-id="p"]').click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("## Later");
  await expect(rail).toContainText("Later");
});

test("a page with columns opens editable in its columns", async ({ page }) => {
  const layout = { blocks: { a: { groupId: "g", columnIndex: 0, orderInColumn: 0 }, b: { groupId: "g", columnIndex: 1, orderInColumn: 0 } }, groups: { g: { columnCount: 2, columnWidths: [0.5, 0.5] } } };
  await openNext(page, { a: block("a", "Paragraph", 0, "left"), b: block("b", "Paragraph", 1, "right"), __rowLayout: layout });
  await expect(editorOf(page)).toHaveAttribute("contenteditable", "true");
  await expect(page.locator('[data-column-group-container="g"] [data-column-index="1"]')).toHaveText("right");
});
