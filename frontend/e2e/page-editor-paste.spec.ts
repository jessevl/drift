/**
 * @file page-editor-paste.spec.ts
 * @description The page editor with the clipboard: Markdown, code, plain text and HTML pasted as blocks, the caret after the pasted content and keys typed straight after landing there, one Undo taking a paste back with the caret
 * still in the page, a picture from the web as an image block, Ctrl+C / Ctrl+X of a selection across blocks (exactly the selected
 * blocks' text) pasting back, and a copy in one page pasting in another.
 */
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem, docOf, expectCaretInBlock, uniqueToken } from "./page-helpers";

test.setTimeout(90_000);

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

type Stored = Record<string, { type: string; meta: { order: number }; value: Array<{ children?: Array<{ text?: string; children?: Array<{ text?: string }> }> }> }>;
const para = (id: string, order: number, text: string, type = "Paragraph", element = "paragraph") => ({ id, type, meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: element, children: [{ text }], props: { nodeType: "block" } }] });

/** Makes a page and opens it. */
async function openNext(page: Page, name: string, doc?: Record<string, unknown>): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `${name} ${token}.dpage`, ...(doc ? { doc } : {}) });
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible({ timeout: TIMEOUTS.navigation });
  return id;
}

async function blocks(page: Page, id: string): Promise<Array<[string, string]>> {
  const doc = JSON.parse((await docOf(page, id)) || "null") as Stored | null;
  return Object.values(doc ?? {})
    .sort((a, b) => a.meta.order - b.meta.order)
    .map((block) => [block.type, (block.value[0]?.children ?? []).map((leaf) => leaf.text ?? (leaf.children ?? []).map((c) => c.text ?? "").join("")).join("")]);
}

/** Fires a paste at the focused element as the browser does. */
async function paste(page: Page, data: Record<string, string>): Promise<void> {
  await page.evaluate((payload) => {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(payload)) transfer.setData(type, value);
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, data);
}

async function startTyping(page: Page): Promise<void> {
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
}

test("pasted Markdown becomes blocks and one Undo takes the paste back, with the caret still in the page", async ({ page }) => {
  const id = await openNext(page, "Paste md");
  await startTyping(page);
  await paste(page, { "text/plain": "# Notes\n\nSome **bold** and `code`.\n\n- one\n- [ ] todo\n\n1. first\n\n> quoted\n\n```js\nconst x = 1;\n```\n\n| X | Y |\n|---|---|\n| 1 | 2 |\n\n---\n\nend" });
  await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
  await expect(page.getByTestId("page-editor").locator("strong").filter({ hasText: "bold" })).toBeVisible();
  await expect.poll(async () => (await blocks(page, id)).map(([type]) => type), { timeout: 15_000 }).toEqual(["HeadingOne", "Paragraph", "BulletedList", "TodoList", "NumberedList", "Blockquote", "Code", "AdvancedTable", "Divider", "Paragraph"]);
  expect((await blocks(page, id)).map(([, text]) => text)).toContain("const x = 1;");
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("heading", { name: "Notes" })).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.closest("[data-testid=page-editor-surface]") != null)).toBe(true);
  await page.keyboard.type("typed");
  await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([["Paragraph", "typed"]]);
});

test("pasted code keeps its text; plain text goes in at the caret, a paragraph per run of lines", async ({ page }) => {
  const id = await openNext(page, "Paste plain");
  await startTyping(page);
  await paste(page, { "text/html": "<pre><code>const y = 2;\nlet z;</code></pre>", "text/plain": "const y = 2;\nlet z;" });
  await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([["Code", "const y = 2;\nlet z;"]]);
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("abc ", { delay: 20 });
  await paste(page, { "text/plain": "Hello world" });
  await page.keyboard.type(" and more", { delay: 20 });
  await paste(page, { "text/plain": "Para A\n\nPara B\nstill B\n\nPara C" });
  await page.keyboard.type(" end", { delay: 20 });
  await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([
    ["Code", "const y = 2;\nlet z;"],
    ["Paragraph", "abc Hello world and more"],
    ["Paragraph", "Para A"],
    ["Paragraph", "Para B\nstill B"],
    ["Paragraph", "Para C end"],
  ]);
});

for (const kind of ["html", "markdown", "list"] as const) {
  test(`${kind} paste, then keys typed at once and Enter, five rounds: each lands after the pasted content`, async ({ page }) => {
    const id = await openNext(page, `Paste ${kind}`);
    await startTyping(page);
    await page.keyboard.type("Top line");
    await page.keyboard.press("Enter");
    const expected: Array<[string, string]> = [["Paragraph", "Top line"]];
    for (let i = 0; i < 5; i++) {
      const typed = `k${i}`;
      if (kind === "html") {
        await paste(page, { "text/html": `<h2>Web head ${i}</h2><p>Web body ${i}</p>`, "text/plain": `Web head ${i}\nWeb body ${i}` });
        expected.push(["HeadingTwo", `Web head ${i}`], ["Paragraph", `Web body ${i}${typed}`]);
      } else if (kind === "markdown") {
        await paste(page, { "text/plain": `## MD head ${i}\n\nMD **bold** ${i}` });
        expected.push(["HeadingTwo", `MD head ${i}`], ["Paragraph", `MD bold ${i}${typed}`]);
      } else {
        await paste(page, { "text/html": `<ul><li>One ${i}</li><li>Two ${i}</li><li>Three ${i}</li></ul>` });
        expected.push(["BulletedList", `One ${i}`], ["BulletedList", `Two ${i}`], ["BulletedList", `Three ${i}${typed}`]);
      }
      await page.keyboard.type(typed);
      await page.keyboard.press("Enter");
    }
    expected.push([kind === "list" ? "BulletedList" : "Paragraph", ""]);
    await expect.poll(() => blocks(page, id), { timeout: 30_000 }).toEqual(expected);
  });
}

test("a web paste keeps a picture from the web as an image block that points at its address", async ({ page }) => {
  const id = await openNext(page, "Web paste");
  await startTyping(page);
  await paste(page, { "text/html": `<p>Before the picture</p><p><a href="https://example.org/"><img src="https://example.org/pic.png" alt="a picture"></a></p><p>After it</p>`, "text/plain": "Before the picture\nAfter it" });
  await expect.poll(async () => (await blocks(page, id)).map(([type]) => type), { timeout: 15_000 }).toEqual(["Paragraph", "Image", "Paragraph"]);
  expect(await docOf(page, id)).toContain('"src":"https://example.org/pic.png"');
  await expect(page.getByTestId("page-editor-surface")).toContainText("After it");
});

test("Ctrl+C and Ctrl+X take only the selected blocks, and the cut ones paste back", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "clipboard permissions are Chromium's");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const doc = { b0: para("b0", 0, "Intro line"), b1: para("b1", 1, "Body five"), b2: para("b2", 2, "Section 2", "HeadingTwo", "heading-two"), b3: para("b3", 3, "Tail") };
  const id = await openNext(page, "Copy", doc);
  // From the end of the first block to the end of the heading: the first block's empty end is left out.
  await page.locator('[data-yoopta-block-id="b0"]').click();
  await page.keyboard.press("End");
  await page.keyboard.down("Shift");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await page.keyboard.up("Shift");
  await page.keyboard.press("Control+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Body five\n\nSection 2");
  await page.keyboard.press("Control+x");
  await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([["Paragraph", "Intro line"], ["Paragraph", "Tail"]]);
  await page.locator('[data-yoopta-block-id="b3"]').click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+v");
  await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([["Paragraph", "Intro line"], ["Paragraph", "Tail"], ["Paragraph", "Body five"], ["HeadingTwo", "Section 2"]]);
  const stored = JSON.parse(await docOf(page, id)) as Stored;
  expect(Object.keys(stored)).toEqual(expect.arrayContaining(["b0", "b3"]));
  expect(Object.keys(stored)).not.toContain("b1");
});

test("blocks copied in one page paste in another, and back", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "clipboard permissions are Chromium's");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const doc = { a: para("a", 0, "Alpha **x**"), b: para("b", 1, "Bravo head", "HeadingTwo", "heading-two"), c: para("c", 2, "Charlie") };
  await openNext(page, "From", doc);
  await page.locator('[data-yoopta-block-id="a"]').click();
  await page.keyboard.press("Home");
  await page.keyboard.down("Shift");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await page.keyboard.up("Shift");
  await page.keyboard.press("Control+c");

  const into = await openNext(page, "Into", { z: para("z", 0, "Zulu") });
  await page.getByTestId("page-editor-surface").getByText("Zulu").click();
  await expectCaretInBlock(page);
  await page.keyboard.press("End");
  await page.keyboard.press("Control+v");
  await expect.poll(() => blocks(page, into), { timeout: 15_000 }).toEqual([["Paragraph", "Zulu"], ["Paragraph", "Alpha **x**"], ["HeadingTwo", "Bravo head"]]);

  // Back: a copy from the start of one block to the end of another, by mouse, pastes in a third page.
  const zulu = await page.getByTestId("page-editor-surface").getByText("Zulu").boundingBox();
  const bravo = await page.getByTestId("page-editor-surface").getByText("Bravo head").boundingBox();
  if (!zulu || !bravo) throw new Error("the blocks are on the page");
  await page.mouse.click(zulu.x + 1, zulu.y + zulu.height / 2);
  await page.keyboard.press("Home");
  await page.keyboard.down("Shift");
  await page.mouse.click(bravo.x + bravo.width - 1, bravo.y + bravo.height / 2);
  await page.keyboard.up("Shift");
  await page.keyboard.press("Control+c");
  const back = await openNext(page, "Back", { y: para("y", 0, "Yankee") });
  await page.locator('[data-yoopta-block-id="y"]').click();
  await expectCaretInBlock(page);
  await page.keyboard.press("End");
  await page.keyboard.press("Control+v");
  await expect.poll(async () => (await blocks(page, back)).map(([type, text]) => `${type}:${text}`), { timeout: 15_000 }).toEqual(["Paragraph:Yankee", "Paragraph:Zulu", "Paragraph:Alpha **x**", "HeadingTwo:Bravo head"]);
});
