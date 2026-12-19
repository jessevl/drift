/**
 * @file pages-keys.spec.ts
 * @description The page editor for a fast typist: from the title to the body at 0, 15 and 25 ms per key, the @ list, table keys, moving a block, the focus after undoing a paste, and the palette's Pages scope.
 */
import { expect, test, type Page } from "@playwright/test";
import { cleanUp, createItem, docOf, expectCaretInBlock, openPage, uniqueToken } from "./page-helpers";

type Block = { type: string; meta: { order: number }; value: Array<{ children?: Array<{ text?: string }> }> };

async function blocks(page: Page, id: string): Promise<Array<[string, string]>> {
  const doc = await docOf(page, id);
  const all = (doc ? (JSON.parse(doc) as Record<string, Block> | null) : null) ?? {};
  return Object.values(all)
    .sort((a, b) => a.meta.order - b.meta.order)
    .map((block) => [block.type, block.value.flatMap((node) => node.children ?? []).map((leaf) => leaf.text ?? "").join("")]);
}

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

test.describe("title to body", () => {
  for (const [delay, cpu] of [[0, 1], [15, 1], [25, 1], [0, 4], [15, 4], [25, 4]]) {
    for (let run = 1; run <= 3; run++) {
      test(`typing right after the title's Enter at ${delay} ms, CPU slowed ${cpu}x, run ${run}`, async ({ page }) => {
        if (cpu > 1) await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: cpu });
        const id = await openPage(page, `Untitled ${token}`);
        const title = page.getByLabel("Page title");
        await title.click();
        await page.keyboard.type(`Title ${token}`, { delay });
        await page.keyboard.press("Enter");
        for (const line of ["Body text", "## Section", "- bread", "[] milk", "1. one"]) {
          await page.keyboard.type(line, { delay });
          if (line !== "1. one") await page.keyboard.press("Enter");
          // Enter on an empty list line leaves the list, as in Notion.
          if (line === "- bread" || line === "[] milk") await page.keyboard.press("Enter");
        }
        await expect
          .poll(() => blocks(page, id), { timeout: 15_000 })
          .toEqual([
            ["Paragraph", "Body text"],
            ["HeadingTwo", "Section"],
            ["BulletedList", "bread"],
            ["TodoList", "milk"],
            ["NumberedList", "one"],
          ]);
      });
    }
  }
});

test.describe("the @ picker filters as you type", () => {
  const popup = (page: Page) => page.getByRole("dialog", { name: "Link to an item or task" });

  test("letters after @ filter, Enter picks, the link replaces the typed text", async ({ page }) => {
    const id = await openPage(page, `Host ${token}`);
    await createItem(page, { type: "page", name: `Quotes ${token}.dpage` });
    await createItem(page, { type: "page", name: `Zebra ${token}.dpage` });
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("See ", { delay: 15 });
    await page.keyboard.type(`@Quo`, { delay: 15 });
    await expect(popup(page)).toBeVisible();
    await page.keyboard.type("tes", { delay: 15 });
    await expect(popup(page).getByRole("option", { name: new RegExp(`Quotes ${token}`) }).first()).toBeVisible();
    await expect(popup(page).getByRole("option", { name: /Zebra/ })).toHaveCount(0);
    await page.keyboard.press("Enter");
    await page.keyboard.type(" for ideas", { delay: 15 });
    await expect.poll(() => docOf(page, id), { timeout: 10_000 }).toContain(`for ideas`);
    const doc = await docOf(page, id);
    expect(doc).toContain(`"text":"Quotes ${token}"`);
    expect(doc).toMatch(/"url":"\/i\/[a-z0-9]{15}"/);
    expect(doc).not.toContain("@");
    expect(doc).toContain(`"text":"See "`);
  });

  test("Escape closes and leaves @text; Backspace past the @ closes", async ({ page }) => {
    const id = await openPage(page, `Esc ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("hi @abc", { delay: 15 });
    await expect(popup(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(popup(page)).toHaveCount(0);
    await page.keyboard.type("d", { delay: 15 });
    await expect(popup(page)).toHaveCount(0);
    await expect.poll(async () => (await blocks(page, id)).map(([, t]) => t).join("|"), { timeout: 10_000 }).toBe("hi @abcd");
    for (let i = 0; i < 5; i++) await page.keyboard.press("Backspace");
    await page.keyboard.type("@x", { delay: 15 });
    await expect(popup(page)).toBeVisible();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await expect(popup(page)).toHaveCount(0);
  });
});

test.describe("table keys", () => {
  test("Tab wraps to the next row's first cell, Shift+Tab goes back, a row is added only from the very last cell", async ({ page }) => {
    await openPage(page, `Table ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("/table");
    await page.getByRole("option", { name: /^Table/ }).first().click();
    const table = page.locator("table").first();
    await expect(table).toBeVisible();
    const rows = table.locator("tr");
    const cols = await rows.first().locator("td, th").count();
    const rowCount = await rows.count();
    expect(cols).toBeGreaterThan(1);
    const cell = (r: number, c: number) => rows.nth(r).locator("td, th").nth(c);
    await cell(0, cols - 1).click();
    await page.keyboard.type("L", { delay: 15 });
    await page.keyboard.press("Tab");
    await page.keyboard.type("N", { delay: 15 });
    await expect(cell(1, 0)).toContainText("N");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.type("M", { delay: 15 });
    await expect(cell(0, cols - 1)).toContainText(/L.*M|LM/);
    expect(await rows.count()).toBe(rowCount);
    // Enter moves down within the column; Shift+Enter writes a new line in the cell.
    await cell(0, 0).click();
    await page.keyboard.type("A", { delay: 15 });
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("B", { delay: 15 });
    expect((await cell(0, 0).innerText()).replace(/\s+/g, " ").trim()).toBe("A B");
    expect(await rows.count()).toBe(rowCount);
    await page.keyboard.press("Enter");
    await page.keyboard.type("D", { delay: 15 });
    await expect(cell(1, 0)).toContainText("D");
    // The very last cell adds a row, and the caret lands in its first cell.
    await cell(rowCount - 1, cols - 1).click();
    await page.keyboard.press("Tab");
    await page.keyboard.type("W", { delay: 15 });
    await expect(rows).toHaveCount(rowCount + 1);
    await expect(cell(rowCount, 0)).toContainText("W");
  });
});

test.describe("move block", () => {
  test("Ctrl+Shift+Up/Down moves the current block; Ctrl+Z puts it back", async ({ page }) => {
    const id = await openPage(page, `Move ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("one", { delay: 15 });
    await page.keyboard.press("Enter");
    await page.keyboard.type("two", { delay: 15 });
    await page.keyboard.press("Enter");
    await page.keyboard.type("three", { delay: 15 });
    await expect.poll(async () => (await blocks(page, id)).map(([, t]) => t), { timeout: 10_000 }).toEqual(["one", "two", "three"]);
    await page.keyboard.press("Control+Shift+ArrowUp");
    await expect.poll(async () => (await blocks(page, id)).map(([, t]) => t), { timeout: 10_000 }).toEqual(["one", "three", "two"]);
    await page.keyboard.press("Control+Shift+ArrowUp");
    await expect.poll(async () => (await blocks(page, id)).map(([, t]) => t), { timeout: 10_000 }).toEqual(["three", "one", "two"]);
    await page.keyboard.press("Control+Shift+ArrowDown");
    await expect.poll(async () => (await blocks(page, id)).map(([, t]) => t), { timeout: 10_000 }).toEqual(["one", "three", "two"]);
    await page.keyboard.press("Control+z");
    await expect.poll(async () => (await blocks(page, id)).map(([, t]) => t), { timeout: 10_000 }).toEqual(["three", "one", "two"]);
  });
});

test.describe("focus after undoing a paste", () => {
  test("the caret is still in the page after Ctrl+Z of a paste, and typing lands", async ({ page }) => {
    const id = await openPage(page, `Paste ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("before", { delay: 15 });
    await page.keyboard.press("Enter");
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "# Pasted heading\n\n- one\n- two\n\n> quote");
      document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect.poll(async () => (await blocks(page, id)).length, { timeout: 10_000 }).toBeGreaterThan(2);
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.activeElement?.closest("[data-testid=page-editor-surface]") != null)).toBe(true);
    await page.keyboard.type("after", { delay: 15 });
    await expect.poll(async () => (await blocks(page, id)).map(([, t]) => t).join("|"), { timeout: 10_000 }).toContain("after");
  });
});

test.describe("Pages has no search of its own", () => {
  test("the pane has no search field, and the palette's Pages scope finds a page by part of its name", async ({ page }) => {
    await openPage(page, `Host ${token}`);
    await createItem(page, { type: "page", name: `Quotes ${token}.dpage` });
    await createItem(page, { type: "page", name: `Zebra ${token}.dpage` });
    await expect(page.getByRole("tree", { name: "Pages" })).toBeVisible();
    await expect(page.getByRole("searchbox", { name: "Search pages" })).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+k");
    const dialog = page.getByRole("dialog", { name: "Command palette" });
    await dialog.getByRole("tab", { name: /^Pages/ }).click();
    await dialog.getByRole("combobox").fill(`otes ${token}`);
    await expect(dialog.getByRole("option", { name: new RegExp(`Quotes ${token}`) }).first()).toBeVisible({ timeout: 10_000 });
    await expect(dialog.getByRole("option", { name: new RegExp(`Zebra ${token}`) })).toHaveCount(0);
  });
});
