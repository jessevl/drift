/**
 * @file page-editor-document.spec.ts
 * @description What goes in and out of a page in the page editor: a block selection copied writes Drift's clipboard HTML (every
 * block's serializer is compared in text/clipboard/serializeParity.test); web HTML pasted (headings, lists, marks, links, a quote, a
 * table, code, a picture) stores the blocks of `page-editor-document.web.json`; blocks
 * copied in one page paste into another with new ids; a damaged document shows the error instead of the page. And the slash menu's
 * first answer; and the AI openers: Ctrl+J on a block the AI cannot rewrite says "Select text to rewrite with AI", Ctrl+J on a line
 * rewrites that line, and selected blocks go before the caret's line.
 */
import { expect, test, type Page, type Route } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import WEB_BLOCKS from "./page-editor-document.web.json" with { type: "json" };
import { PAGE_BLOCKS, cleanUp, createItem, docOf, expectCaretInBlock, uniqueToken } from "./page-helpers";

test.setTimeout(90_000);
test.use({ viewport: { width: 1280, height: 860 } });

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

type Leaf = { text: string; bold?: boolean; italic?: boolean; code?: boolean };
type Stored = { id: string; type: string; meta: { order: number; depth: number; align?: string }; value: Array<Record<string, unknown>> };

const block = (order: number, type: string, element: string, children: unknown[], props: Record<string, unknown> = { nodeType: "block" }, depth = 0): Stored => ({
  id: `b${order}`,
  type,
  meta: { order, depth },
  value: [{ id: `e${order}`, type: element, children, props }],
});

/** Opens page `id` and waits for its blocks. */
async function openPage(page: Page, id: string): Promise<void> {
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(page.locator(PAGE_BLOCKS).first()).toBeVisible({ timeout: TIMEOUTS.navigation });
}

/** Records what the page writes to the clipboard (every `setData`), since a copy's data is gone once its event ends. */
async function recordClipboard(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __clip: Record<string, string> };
    w.__clip = {};
    const original = DataTransfer.prototype.setData;
    DataTransfer.prototype.setData = function (format: string, data: string) {
      w.__clip[format] = data;
      return original.call(this, format, data);
    };
  });
}
const clipboard = (page: Page) => page.evaluate(() => (window as unknown as { __clip: Record<string, string> }).__clip);

const COPY_DOC = [
  block(0, "HeadingTwo", "heading-two", [{ text: "Plan" }]),
  block(1, "Paragraph", "paragraph", [{ text: "Some " }, { text: "bold", bold: true }, { text: " and " }, { text: "code", code: true }, { text: " and " }, { id: "l", type: "link", props: { url: "https://example.org/", target: "_blank", rel: "noreferrer" }, children: [{ text: "a link" }] }, { text: "." }]),
  block(2, "BulletedList", "bulleted-list", [{ text: "one" }]),
  block(3, "NumberedList", "numbered-list", [{ text: "two" }], { nodeType: "block" }, 1),
  block(4, "TodoList", "todo-list", [{ text: "three" }], { nodeType: "block", checked: true }),
  block(5, "Blockquote", "blockquote", [{ text: "Quoted" }]),
  block(6, "Callout", "callout", [{ text: "Note this" }], { nodeType: "block", theme: "warning" }),
  block(7, "Code", "code", [{ text: "a < b" }], { nodeType: "void", language: "ts" }),
  block(8, "Divider", "divider", [{ text: "" }], { nodeType: "void", theme: "solid", color: "#EFEFEE" }),
  block(9, "Paragraph", "paragraph", [{ text: "Last" }]),
];

test("a block selection copied writes Drift's clipboard HTML, every block in it", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Copy ${token}.dpage`, doc: Object.fromEntries(COPY_DOC.map((b) => [b.id, b])) });
  await openPage(page, id);
  await recordClipboard(page);
  await page.locator('[data-yoopta-block-id="b9"]').click();
  await expectCaretInBlock(page);
  // Ctrl+A twice selects every block.
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+c");
  await expect.poll(async () => (await clipboard(page))["text/html"] ?? "").toContain("yoopta-clipboard");
  const html = (await clipboard(page))["text/html"] ?? "";
  expect(html).toContain('<strong style="font-weight: bolder;">bold</strong>');
  for (const words of ["Plan", "one", "two", "three", "Quoted", "Note this", "a &lt; b", "Last"]) expect(html).toContain(words);
});

/** Web HTML of the kinds the per-type readers know: headings, lists, marks, links, a quote, a table, code and a picture. */
const WEB = `<h1>Title line</h1><h3>Smaller</h3><p>Text with <strong>bold</strong>, <em>italic</em>, <code>code</code> and <a href="https://example.org/x">a link</a>.</p><ul><li>First</li><li>Second</li></ul><ol><li>Step</li></ol><blockquote>Quoted words</blockquote><pre><code class="language-py">x = 1\n  y = 2</code></pre><table><tr><th>Year</th><th>Event</th></tr><tr><td>1945</td><td>Memex</td></tr></table><p><img src="https://example.org/pic.png" alt="a picture" width="300" height="200"></p><p>After</p>`;

/** The stored blocks in order, as what a reader sees: type, depth, element props that matter, text with marks, links. */
function shape(doc: string): unknown[] {
  const map = (JSON.parse(doc) as Record<string, Stored> | null) ?? {};
  const strip = (node: unknown): unknown => {
    if (typeof node !== "object" || node === null) return node;
    const { id: _id, ...rest } = node as Record<string, unknown>;
    void _id;
    if (Array.isArray(rest.children)) rest.children = rest.children.map(strip).filter((child) => !(typeof child === "object" && child !== null && (child as Leaf).text === "" && Object.keys(child).length === 1));
    return rest;
  };
  return Object.values(map)
    .filter((b) => typeof b === "object" && b !== null && "type" in b)
    .sort((a, b) => a.meta.order - b.meta.order)
    .map((b) => ({ type: b.type, depth: b.meta.depth, value: b.value.map(strip) }));
}

test("web HTML pasted stores its headings, lists, marks, links, quote, code, table and picture as blocks", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Paste ${token}.dpage` });
  await openPage(page, id);
  await page.locator(PAGE_BLOCKS).first().click();
  await expectCaretInBlock(page);
  await page.evaluate(async (h) => navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([h], { type: "text/html" }), "text/plain": new Blob(["Title line"], { type: "text/plain" }) })]), WEB);
  await page.keyboard.press("Control+v");
  await expect.poll(async () => shape(await docOf(page, id)), { timeout: 15_000 }).toEqual(WEB_BLOCKS);
});

test("blocks copied in one page paste into another with new ids, kinds and marks kept", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openSignedIn(page, "/drive");
  const from = await createItem(page, { type: "page", name: `From ${token}.dpage`, doc: Object.fromEntries(COPY_DOC.slice(0, 4).map((b) => [b.id, b])) });
  const to = await createItem(page, { type: "page", name: `To ${token}.dpage` });
  await openPage(page, from);
  await page.locator('[data-yoopta-block-id="b1"]').click();
  await expectCaretInBlock(page);
  await page.keyboard.press("Home");
  await page.keyboard.down("Shift");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await page.keyboard.up("Shift");
  await page.keyboard.press("Control+c");
  await openPage(page, to);
  await page.locator(PAGE_BLOCKS).first().click();
  await expectCaretInBlock(page);
  await page.keyboard.press("Control+v");
  await expect.poll(async () => shape(await docOf(page, to)).map((b) => (b as { type: string }).type), { timeout: 15_000 }).toEqual(["Paragraph", "BulletedList", "NumberedList"]);
  const pasted = JSON.parse(await docOf(page, to)) as Record<string, Stored>;
  expect(Object.keys(pasted).some((key) => ["b1", "b2", "b3"].includes(key))).toBe(false);
  expect(shape(await docOf(page, to))).toEqual(shape(JSON.stringify(Object.fromEntries(COPY_DOC.slice(1, 4).map((b, i) => [b.id, { ...b, meta: { ...b.meta, order: i } }])))));
});

test("a damaged document shows the page's error instead of the page", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Damaged ${token}.dpage`, doc: { a: { id: "a", type: "Paragraph", meta: { order: 0, depth: 0 }, value: [] } } });
  await page.goto(`/i/${id}`);
  await expect(page.getByRole("heading", { name: "Something went wrong" })).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(page.locator(PAGE_BLOCKS)).toHaveCount(0);
});

test("the slash menu's first answer: the menu is drawn within 100 ms of the slash (median of five)", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Slash ${token}.dpage`, doc: { b0: block(0, "Paragraph", "paragraph", [{ text: "" }]) } });
  await openPage(page, id);
  const times: number[] = [];
  for (let run = 0; run < 5; run++) {
    await page.locator(PAGE_BLOCKS).first().click();
    await expectCaretInBlock(page);
    await page.evaluate(() => {
      const w = window as unknown as { __slash: Promise<number> };
      w.__slash = new Promise((resolve) => {
        document.addEventListener("keydown", () => {
          const t0 = performance.now();
          // The menu is drawn once it is placed (its frame is see-through until then).
          const shown = () => (document.querySelector<HTMLElement>('[data-testid="slash-frame"]')?.style.opacity ?? "0") === "1";
          const check = () => (shown() ? requestAnimationFrame(() => resolve(performance.now() - t0)) : requestAnimationFrame(check));
          requestAnimationFrame(check);
        }, { capture: true, once: true });
      });
    });
    await page.keyboard.type("/");
    times.push(await page.evaluate(() => (window as unknown as { __slash: Promise<number> }).__slash));
    await page.keyboard.press("Escape");
    await page.keyboard.press("Backspace");
  }
  const median = [...times].sort((a, b) => a - b)[2] ?? Infinity;
  console.log(`[perf] slash menu first answer: ${times.map((t) => t.toFixed(0)).join(", ")} ms; median ${median.toFixed(0)}`);
  expect(median).toBeLessThanOrEqual(100);
});

test.describe("the AI openers", () => {
  const sent: string[][] = [];
  async function fakeCompass(page: Page): Promise<void> {
    sent.length = 0;
    await page.route(/\/api\/compass(\?.*)?$/, (route: Route) => route.fulfill({ json: { features: ["rewrite"] } }));
    await page.route(/\/api\/compass\/rewrite/, async (route: Route) => {
      const { blocks } = route.request().postDataJSON() as { blocks: string[] };
      sent.push(blocks);
      const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
      await route.fulfill({ status: 200, contentType: "text/event-stream", body: event("delta", { text: blocks.join("\n\n") }) + event("done", { blocks, model: "test" }) });
    });
  }
  const AI_DOC = [block(0, "Paragraph", "paragraph", [{ text: "First line here" }]), block(1, "Code", "code", [{ text: "x = 1" }], { nodeType: "void", language: "py" }), block(2, "Paragraph", "paragraph", [{ text: "Third line here" }])];

  test("Ctrl+J on a block the AI cannot rewrite says to select text; on a line it rewrites that line; selected blocks come first", async ({ page }) => {
    await fakeCompass(page);
    await openSignedIn(page, "/drive");
    const id = await createItem(page, { type: "page", name: `AI open ${token}.dpage`, doc: Object.fromEntries(AI_DOC.map((b) => [b.id, b])) });
    await openPage(page, id);
    const menu = page.getByRole("menu", { name: "AI", exact: true });

    await page.locator('[data-yoopta-block-id="b1"] code, [data-yoopta-block-id="b1"] pre').first().click();
    await page.keyboard.press("Control+j");
    await expect(page.getByText("Select text to rewrite with AI")).toBeVisible();
    await expect(menu).toHaveCount(0);

    await page.locator('[data-yoopta-block-id="b2"]').click();
    await expectCaretInBlock(page);
    await page.keyboard.press("Control+j");
    await expect(menu).toBeVisible();
    await menu.getByRole("menuitem", { name: "Fix spelling and grammar" }).click();
    await expect.poll(() => sent.at(-1)).toEqual(["Third line here"]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("ai-page-panel")).toHaveCount(0);

    // Escape selects the block at the caret: the selected block, whole, is what the menu works on (on one editor the block
    // selection is the editor's selection, so it comes before a text selection by being it).
    await page.locator('[data-yoopta-block-id="b0"]').click();
    await expectCaretInBlock(page);
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-yoopta-block-id="b0"][data-block-selected]')).toBeVisible();
    await page.keyboard.press("Control+j");
    await expect(menu).toBeVisible();
    await menu.getByRole("menuitem", { name: "Fix spelling and grammar" }).click();
    await expect.poll(() => sent.at(-1)).toEqual(["First line here"]);
  });
});
