/**
 * @file pages-code.spec.ts
 * @description The code block: ``` and Space or Enter makes one, Enter adds a line that keeps the indent, Tab and Shift+Tab indent, Shift+Enter or two empty lines or ArrowDown leave it, the slash menu offers "Code", the language label and Copy show on hover, pasted fences and `<pre>` land in it, and old documents with a Code block (no language) still open.
 */
import { expect, test, type Page } from "@playwright/test";
import { cleanUp, createItem, docOf, expectCaretInBlock, openPage, uniqueToken } from "./page-helpers";
import { openSignedIn } from "./test-config";

type Block = { type: string; meta: { order: number }; value: Array<{ props?: { language?: string }; children?: Array<{ text?: string }> }> };

/** The page's blocks in order: type, language and the whole text (line breaks kept). */
async function blocks(page: Page, id: string): Promise<Array<{ type: string; language: string; text: string }>> {
  const doc = await docOf(page, id);
  const all = (doc ? (JSON.parse(doc) as Record<string, Block> | null) : null) ?? {};
  return Object.values(all)
    .sort((a, b) => a.meta.order - b.meta.order)
    .map((block) => ({ type: block.type, language: block.value[0]?.props?.language ?? "", text: (block.value[0]?.children ?? []).map((leaf) => leaf.text ?? "").join("") }));
}

async function startBlock(page: Page, name: string): Promise<string> {
  const id = await openPage(page, name);
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
  await expect(page.getByText("Synced")).toBeVisible();
  return id;
}

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

test.describe("Code block", () => {
  test("``` and Space makes a code block; Enter keeps the indent, Tab and Shift+Tab indent, two empty lines leave it", async ({ page }) => {
    const id = await startBlock(page, `Code keys ${token}`);
    await page.keyboard.type("``` ");
    const code = page.locator("[data-element-type=code]");
    await expect(code).toBeVisible();
    await page.keyboard.type("function f() {");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.type("return 1;");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.type("}");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("after");
    await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([
      { type: "Code", language: "", text: "function f() {\n  return 1;\n}" },
      { type: "Paragraph", language: "", text: "after" },
    ]);
  });

  test("Shift+Enter and ArrowDown leave the block; ```ts Enter keeps the language", async ({ page }) => {
    const id = await startBlock(page, `Code leave ${token}`);
    await page.keyboard.type("```ts");
    await page.keyboard.press("Enter");
    await page.keyboard.type("a  b");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("one");
    await page.keyboard.press("Enter");
    await page.keyboard.type("``` ");
    await page.keyboard.type("x");
    await expect(page.locator("[data-element-type=code]").last()).toContainText("x");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.type("two");
    await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([
      { type: "Code", language: "ts", text: "a  b" },
      { type: "Paragraph", language: "", text: "one" },
      { type: "Code", language: "", text: "x" },
      { type: "Paragraph", language: "", text: "two" },
    ]);
  });

  test("the slash menu offers Code, the label takes a language, Copy copies the text", async ({ page }) => {
    // The system clipboard is shared by the browsers of parallel workers, so the write is captured instead of read back.
    await page.addInitScript(() => {
      (window as unknown as { copied: string[] }).copied = [];
      Object.defineProperty(navigator, "clipboard", { value: { writeText: (text: string) => { (window as unknown as { copied: string[] }).copied.push(text); return Promise.resolve(); } } });
    });
    const id = await startBlock(page, `Code slash ${token}`);
    await page.keyboard.type("/code");
    await page.getByRole("option", { name: /^Code/ }).first().click();
    const code = page.locator("[data-element-type=code]");
    await expect(code).toBeVisible();
    await page.keyboard.type("echo   hi");
    await code.hover();
    await expect(code.getByRole("button", { name: "Copy code" })).toBeVisible();
    await code.getByRole("textbox", { name: "Code language" }).fill("bash");
    await code.getByRole("button", { name: "Copy code" }).click();
    await expect(code.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual(["echo   hi"]);
    await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([{ type: "Code", language: "bash", text: "echo   hi" }]);
  });

  test("pasted Markdown fences and HTML <pre> become code blocks that keep their lines", async ({ page }) => {
    const id = await startBlock(page, `Code paste ${token}`);
    const paste = (data: Record<string, string>) =>
      page.evaluate((formats) => {
        const transfer = new DataTransfer();
        for (const [type, value] of Object.entries(formats)) transfer.setData(type, value);
        document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
      }, data);
    await paste({ "text/plain": "intro\n\n```py\nif x:\n    y = 1\n\nz = 2\n```\n\noutro" });
    await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([
      { type: "Paragraph", language: "", text: "intro" },
      { type: "Code", language: "py", text: "if x:\n    y = 1\n\nz = 2" },
      { type: "Paragraph", language: "", text: "outro" },
    ]);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await paste({ "text/html": '<p>see</p><pre><code class="language-js">let a = 1;\n  let b;</code></pre>', "text/plain": "see\nlet a = 1;\n  let b;" });
    await expect
      .poll(async () => (await blocks(page, id)).filter((b) => b.type === "Code").map((b) => [b.language, b.text]), { timeout: 15_000 })
      .toEqual([["py", "if x:\n    y = 1\n\nz = 2"], ["js", "let a = 1;\n  let b;"]]);
  });

  test("an older document with a code block and no language still opens", async ({ page }) => {
    await openSignedIn(page, "/pages");
    const doc = JSON.stringify({ c: { id: "c", type: "Code", meta: { order: 0, depth: 0 }, value: [{ id: "e", type: "code", children: [{ text: "make check" }], props: { nodeType: "block" } }] } });
    const id = await createItem(page, { type: "page", name: `Old code ${token}.dpage`, doc });
    await page.goto(`/i/${id}`);
    await expect(page.locator("[data-element-type=code]")).toContainText("make check");
  });
});
