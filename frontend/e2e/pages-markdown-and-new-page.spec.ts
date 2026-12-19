/**
 * @file pages-markdown-and-new-page.spec.ts
 * @description End-to-end tests of writing a page: Markdown and code pasted into a page become blocks (one Undo reverts the paste), "Export as Markdown" in the page menu downloads the Markdown file, a new page puts the caret in its title and Enter moves into the body, and keys typed at 15 ms per key keep their order across Enter, list and heading shortcuts and `---`.
 */
import { expect, test, type Page } from "@playwright/test";
import { cleanUp, docOf, openPage, session, uniqueToken } from "./page-helpers";

type Block = { type: string; meta: { order: number; depth: number }; value: Array<{ children?: Array<{ text?: string; bold?: boolean; code?: boolean }> }> };

/** The page's blocks in order, as [type, text]. */
function blocksOf(doc: string | undefined): Array<[string, string]> {
  const blocks = doc ? (JSON.parse(doc) as Record<string, Block> | null) : null;
  return Object.values(blocks ?? {})
    .sort((a, b) => a.meta.order - b.meta.order)
    .map((block) => [block.type, block.value.flatMap((node) => node.children ?? []).map((leaf) => leaf.text ?? "").join("")]);
}

/** Pastes the given clipboard formats into the focused element, as a user's Ctrl+V would. */
async function paste(page: Page, data: Record<string, string>): Promise<void> {
  // The caret must be in a block: a paste sent to the body (the click on the trailing space has not landed yet) goes nowhere.
  await caretInBlock(page);
  await page.evaluate((formats) => {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(formats)) transfer.setData(type, value);
    document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, data);
}

/** The caret is in a block: typing or a paste sent while the click on the trailing space has not landed yet goes to the body and is lost. */
async function caretInBlock(page: Page): Promise<void> {
  await page.waitForFunction(() => document.activeElement?.getAttribute("contenteditable") === "true");
}

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

test.describe("writing a page", () => {
  test("pasted Markdown becomes blocks and one Undo takes the paste back", async ({ page }) => {
    const id = await openPage(page, `Paste md ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expect(page.getByText("Synced")).toBeVisible();
    await caretInBlock(page);
    await paste(page, { "text/plain": "# Notes\n\nSome **bold** and `code`.\n\n- one\n- [ ] todo\n\n1. first\n\n> quoted\n\n```js\nconst x = 1;\n```\n\n| X | Y |\n|---|---|\n| 1 | 2 |\n\n---\n\nend" });
    await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
    await expect(page.locator("strong, b").filter({ hasText: "bold" }).first()).toBeVisible();
    await expect.poll(async () => blocksOf(await docOf(page, id)).map(([type]) => type), { timeout: 15_000 }).toEqual(["HeadingOne", "Paragraph", "BulletedList", "TodoList", "NumberedList", "Blockquote", "Code", "AdvancedTable", "Divider", "Paragraph"]);
    expect(blocksOf(await docOf(page, id)).map(([, text]) => text)).toContain("const x = 1;");
    await page.keyboard.press("Control+z");
    await expect(page.getByRole("heading", { name: "Notes" })).toHaveCount(0);
  });

  test("pasted code and plain text keep their text", async ({ page }) => {
    const id = await openPage(page, `Paste code ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expect(page.getByText("Synced")).toBeVisible();
    await caretInBlock(page);
    await paste(page, { "text/html": "<pre><code>const y = 2;\nlet z;</code></pre>", "text/plain": "const y = 2;\nlet z;" });
    await expect.poll(async () => blocksOf(await docOf(page, id)).map(([, text]) => text), { timeout: 15_000 }).toEqual(["const y = 2;\nlet z;"]);
  });

  test("Export as Markdown is in the page menu and downloads the .md file", async ({ page }) => {
    await openPage(page, `Export md ${token}`);
    await page.getByRole("button", { name: "More", exact: true }).first().click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Export as Markdown" }).click();
    expect((await download).suggestedFilename()).toMatch(/\.md$/);
  });

  test("a new page puts the caret in its title, Enter goes to the body, and an empty page shows a hint", async ({ page }) => {
    await openPage(page, `New page home ${token}`);
    await page.goto("/pages");
    await page.getByRole("button", { name: "New page", exact: true }).first().click();
    const title = page.getByRole("textbox", { name: "Page title" });
    await expect(title).toBeFocused();
    await expect(page.getByTestId("page-editor-surface")).toHaveAttribute("data-empty-page", "true");
    await page.keyboard.type(`Brand new ${token}`);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: "Page content" }).first()).toBeFocused();
    await page.keyboard.type("body");
    await expect(page.getByTestId("page-editor-surface")).not.toHaveAttribute("data-empty-page", "true");
    await expect(title).toHaveValue(`Brand new ${token}`);
    // Enter in the first line of a page reached from the title splits it, without a click first.
    await page.keyboard.press("Enter");
    await page.keyboard.type("second");
    await expect(page.getByTestId("page-editor-surface").locator("[data-yoopta-block]")).toHaveCount(2);
  });

  test("a new page that was only opened goes away when you leave it, without a trash entry; one that was typed in stays", async ({ page }) => {
    const idFromUrl = () => new URL(page.url()).pathname.split("/").pop() ?? "";
    const exists = async (id: string) => {
      const { token: auth } = await session(page);
      return (await page.request.get(`/api/collections/items/records/${id}`, { headers: { Authorization: auth } })).status() === 200;
    };
    await openPage(page, `Keeper ${token}`);
    await page.goto("/pages");
    await page.getByRole("button", { name: "New page", exact: true }).first().click();
    await expect(page.getByRole("textbox", { name: "Page title" })).toBeFocused();
    const untouched = idFromUrl();
    await expect.poll(() => exists(untouched), { timeout: 15_000 }).toBe(true);
    await page.getByRole("link", { name: "Pages", exact: true }).first().click();
    await expect(page).toHaveURL(/\/pages$/);
    await expect.poll(() => exists(untouched), { timeout: 30_000 }).toBe(false);

    await page.getByRole("button", { name: "New page", exact: true }).first().click();
    const titled = page.getByRole("textbox", { name: "Page title" });
    await expect(titled).toBeFocused();
    await page.keyboard.type(`Kept ${token}`);
    await page.keyboard.press("Enter");
    const kept = idFromUrl();
    await page.getByRole("link", { name: "Pages", exact: true }).first().click();
    await expect(page).toHaveURL(/\/pages$/);
    await page.waitForTimeout(6000);
    expect(await exists(kept)).toBe(true);
  });

  test("fast typing keeps its order across Enter, shortcuts and a divider", async ({ page }) => {
    const id = await openPage(page, `Fast typing ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expect(page.getByText("Synced")).toBeVisible();
    await caretInBlock(page);
    const type = (text: string) => page.keyboard.type(text, { delay: 15 });
    await type("# Big heading");
    await page.keyboard.press("Enter");
    await type("- first item");
    await page.keyboard.press("Enter");
    await type("second item");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await type("chilli powder 2 tsp");
    await page.keyboard.press("Enter");
    await type("---");
    await page.keyboard.press("Enter");
    await type("after");
    await expect
      .poll(async () => blocksOf(await docOf(page, id)), { timeout: 15_000 })
      .toEqual([
        ["HeadingOne", "Big heading"],
        ["BulletedList", "first item"],
        ["BulletedList", "second item"],
        ["Paragraph", "chilli powder 2 tsp"],
        ["Divider", ""],
        ["Paragraph", "after"],
      ]);
  });

  test("a laptop-wide stage shows the compact outline, and Ctrl+F finds text in the page", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPage(page, `Find ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expect(page.getByText("Synced")).toBeVisible();
    await caretInBlock(page);
    await paste(page, { "text/plain": "# Alpha\n\nthe quick brown fox\n\n## Beta\n\nanother Fox and a fox" });
    await expect(page.getByRole("complementary", { name: "Page outline" })).toBeVisible();
    // With the sidebar open the stage is too narrow for the full rail: the slim ticks stand in and open on hover.
    const ticks = page.getByRole("button", { name: "On this page" });
    if (await ticks.count()) {
      await ticks.hover();
      await expect(page.getByRole("navigation", { name: "On this page" }).getByRole("button", { name: "Beta" })).toBeVisible();
    }

    await page.keyboard.press("Control+f");
    const find = page.getByRole("textbox", { name: "Find in page" });
    await expect(find).toBeFocused();
    await find.fill("fox");
    await expect(page.getByRole("search", { name: "Find in page" })).toContainText("1 of 3");
    await find.press("Enter");
    await expect(page.getByRole("search", { name: "Find in page" })).toContainText("2 of 3");
    await find.press("Shift+Enter");
    await expect(page.getByRole("search", { name: "Find in page" })).toContainText("1 of 3");
    await find.press("Escape");
    await expect(page.getByRole("search", { name: "Find in page" })).toHaveCount(0);
  });

  test("[[ opens the link picker like @, without leaving the brackets", async ({ page }) => {
    await openPage(page, `Brackets ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expect(page.getByText("Synced")).toBeVisible();
    await caretInBlock(page);
    await page.keyboard.type("see [[");
    await expect(page.getByRole("dialog", { name: "Link to an item or task" })).toBeVisible();
    // The typed brackets stay in the page while the list is open; the pick replaces them with the link.
    await expect(page.getByTestId("page-editor-surface")).toContainText("see [[");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Link to an item or task" })).toBeHidden();
    await expect(page.getByTestId("page-editor-surface")).not.toContainText("[");
  });
});

test.describe("writing a page on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the phone toolbar has a photo button that inserts the chosen image", async ({ page }) => {
    await openPage(page, `Phone photo ${token}`);
    await page.getByTestId("page-editor-trailing-space").tap();
    const bar = page.getByRole("toolbar", { name: "Text formatting" });
    await expect(bar.getByRole("button", { name: "To-do list" })).toBeVisible();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), bar.getByRole("button", { name: "Add a photo" }).dispatchEvent("mousedown")]);
    expect(chooser.isMultiple()).toBe(true);
    await chooser.setFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64") });
    await expect(page.getByTestId("page-editor-surface").locator("img").first()).toBeVisible();
  });
});
