/**
 * @file page-editor-blocks.spec.ts
 * @description The richer blocks of the page editor on real pages: the toggle (`+` Space,
 * Enter adds a line inside, the chevron hides it and a reload keeps it hidden, Tab and Shift+Tab move a block in and out), a Tabs
 * block opening as toggles and stored so only once the page is edited, the code block (indent, Tab, the exits, the language
 * field, Copy), the callout's theme, the live table of contents, the link card and the bookmark, and item embeds (a page and a task
 * list completed in place, display switches, Remove keeps the item), "Delete file too" after the last embed of an item is
 * removed (not for an item embedded elsewhere), an old Pdf block as an inline file.
 */
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem, docOf, session, uniqueToken } from "./page-helpers";
import { createList, createTask, tasksNamed } from "./tasks-helpers";

test.setTimeout(90_000);

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

type Block = { id: string; type: string; meta: { order: number; depth: number } & Record<string, unknown>; value: Array<{ type: string; props?: Record<string, unknown>; children: Array<{ text?: string }> }> };

const ELEMENT: Record<string, string> = { Paragraph: "paragraph", HeadingOne: "heading-one", HeadingTwo: "heading-two", Toggle: "toggle", Code: "code", Callout: "callout" };
const text = (id: string, type: string, order: number, words: string, depth = 0, props: Record<string, unknown> = {}) => ({
  id,
  type,
  meta: { order, depth },
  value: [{ id: `${id}-e`, type: ELEMENT[type], children: [{ text: words }], props: { nodeType: "block", ...props } }],
});
const voidOf = (id: string, type: string, element: string, order: number, props: Record<string, unknown>) => ({
  id,
  type,
  meta: { order, depth: 0 },
  value: [{ id: `${id}-e`, type: element, children: [{ text: "" }], props: { nodeType: "void", ...props } }],
});

/** Makes a page through the API and opens it. */
async function openNext(page: Page, doc: Record<string, unknown>): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Blocks ${token}.dpage`, doc });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  return id;
}

/** The stored blocks in order. */
async function stored(page: Page, id: string): Promise<Block[]> {
  const doc = JSON.parse(await docOf(page, id)) as Record<string, Block>;
  return Object.values(doc)
    .filter((b) => b && typeof b === "object" && "meta" in b)
    .sort((a, b) => a.meta.order - b.meta.order);
}
const lines = (blocks: Block[]) => blocks.map((b) => [b.type, b.value[0]?.children.map((c) => c.text ?? "").join("") ?? "", b.meta.depth]);

/** Clicks at the end of the text of block `id`. */
async function caretAtEnd(page: Page, id: string): Promise<void> {
  await page.locator(`[data-yoopta-block-id="${id}"]`).click();
  await page.keyboard.press("End");
}

/** Clicks the last line of code block `id` and goes to its end. */
async function caretAtCodeEnd(page: Page, id: string): Promise<void> {
  const text = page.locator(`[data-yoopta-block-id="${id}"] .en-code-text`);
  const box = await text.boundingBox();
  await text.click({ position: { x: 8, y: (box?.height ?? 16) - 8 } });
  await page.keyboard.press("End");
}

test("+ and Space make a toggle, Enter adds a line inside, the chevron hides it and a reload keeps it hidden; Tab and Shift+Tab move a block in and out", async ({ page }) => {
  const id = await openNext(page, { a: text("a", "Paragraph", 0, ""), z: text("z", "Paragraph", 1, "outside") });
  await caretAtEnd(page, "a");
  await page.keyboard.type("+ Details");
  await page.keyboard.press("Enter");
  await page.keyboard.type("hidden line");
  await expect.poll(async () => lines(await stored(page, id))).toEqual([["Toggle", "Details", 0], ["Paragraph", "hidden line", 1], ["Paragraph", "outside", 0]]);

  await page.getByRole("button", { name: "Hide what is inside" }).click();
  await expect(page.getByText("hidden line")).toBeHidden();
  await page.reload();
  await expect(page.getByRole("button", { name: "Show what is inside" })).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(page.getByText("hidden line")).toBeHidden();
  await page.getByRole("button", { name: "Show what is inside" }).click();
  await expect(page.getByText("hidden line")).toBeVisible();

  // "outside" goes into the toggle's body with Tab, and out again with Shift+Tab.
  await caretAtEnd(page, "z");
  await page.keyboard.press("Tab");
  await expect.poll(async () => (await stored(page, id)).map((b) => b.meta.depth)).toEqual([0, 1, 1]);
  await page.keyboard.press("Shift+Tab");
  await expect.poll(async () => (await stored(page, id)).map((b) => b.meta.depth)).toEqual([0, 1, 0]);
});

test("a Tabs block opens as one toggle per tab with its lines inside, and is stored so only once the page is edited", async ({ page }) => {
  const tabs = {
    id: "tabs",
    type: "Tabs",
    meta: { order: 1, depth: 0 },
    value: [
      {
        id: "c",
        type: "tabs-container",
        props: { activeTabId: "t1", nodeType: "block" },
        children: [
          { id: "list", type: "tabs-list", children: [{ id: "t1", type: "tabs-item-heading", children: [{ text: "Monday" }] }, { id: "t2", type: "tabs-item-heading", children: [{ text: "Tuesday" }] }] },
          { id: "p1", type: "tabs-item-content", props: { referenceId: "t1" }, children: [{ text: "swim\nrun" }] },
          { id: "p2", type: "tabs-item-content", props: { referenceId: "t2" }, children: [{ text: "rest" }] },
        ],
      },
    ],
  };
  const id = await openNext(page, { a: text("a", "Paragraph", 0, "Week"), tabs });
  for (const words of ["Monday", "swim", "run", "Tuesday", "rest"]) await expect(page.getByText(words, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Hide what is inside" })).toHaveCount(2);
  // Only looked at: the stored page still has its Tabs block.
  await page.waitForTimeout(1500);
  expect((await stored(page, id)).map((b) => b.type)).toEqual(["Paragraph", "Tabs"]);

  await caretAtEnd(page, "a");
  await page.keyboard.type("!");
  await expect.poll(async () => lines(await stored(page, id))).toEqual([
    ["Paragraph", "Week!", 0],
    ["Toggle", "Monday", 0],
    ["Paragraph", "swim", 1],
    ["Paragraph", "run", 1],
    ["Toggle", "Tuesday", 0],
    ["Paragraph", "rest", 1],
  ]);
});

test("``` and Space make a code block; Enter keeps the indent, Tab and Shift+Tab indent, two empty lines leave it; Shift+Enter and ArrowDown leave it", async ({ page }) => {
  const id = await openNext(page, { a: text("a", "Paragraph", 0, "") });
  await caretAtEnd(page, "a");
  await page.keyboard.type("``` ");
  await page.keyboard.type("if (x) {");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("go();");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.type("}");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("after");
  await expect.poll(async () => lines(await stored(page, id))).toEqual([["Code", "if (x) {\n  go();\n}", 0], ["Paragraph", "after", 0]]);

  const code = (await stored(page, id))[0]?.id ?? "";
  await caretAtCodeEnd(page, code);
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("A");
  await caretAtCodeEnd(page, code);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("B");
  // ArrowDown at the end goes into an empty paragraph below, else into a new one.
  await expect.poll(async () => lines(await stored(page, id)).map((l) => l[1])).toEqual(["if (x) {\n  go();\n}", "B", "A", "after"]);
});

test("the code block's language field takes a language, and Copy copies its text", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await openNext(page, { c: text("c", "Code", 0, "print(1)", 0, { language: "" }) });
  const field = page.getByRole("textbox", { name: "Code language" });
  await field.fill("py");
  await expect.poll(async () => (await stored(page, id))[0]?.value[0]?.props?.language).toBe("py");
  await page.getByRole("button", { name: "Copy code" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("print(1)");
  // Enter in the field goes back to the code.
  await field.press("Enter");
  await page.keyboard.type("!");
  await expect.poll(async () => lines(await stored(page, id))[0]?.[1]).toBe("print(1)!");
});

test("a callout's theme is chosen from its corner and colours its fill", async ({ page }) => {
  const id = await openNext(page, { c: text("c", "Callout", 0, "Careful", 0, { theme: "default" }) });
  const callout = page.locator('[data-element-type="callout"]');
  const before = await callout.evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.getByRole("combobox", { name: "Callout theme" }).click();
  await page.getByRole("option", { name: "Warning" }).click();
  await expect.poll(async () => (await stored(page, id))[0]?.value[0]?.props?.theme).toBe("warning");
  await expect(callout).toHaveAttribute("data-theme", "warning");
  expect(await callout.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(before);
  expect(await callout.evaluate((el) => getComputedStyle(el).borderLeftWidth)).toBe("0px");
});

test("the table of contents lists the headings live and takes the caret to one", async ({ page }) => {
  await openNext(page, {
    toc: voidOf("toc", "TableOfContents", "table-of-contents", 0, {}),
    h: text("h", "HeadingOne", 1, "Intro"),
    p: text("p", "Paragraph", 2, "body"),
  });
  const toc = page.getByTestId("table-of-contents");
  await expect(toc.getByRole("button")).toHaveText(["Intro"]);
  await caretAtEnd(page, "p");
  await page.keyboard.press("Enter");
  await page.keyboard.type("## Details");
  await expect(toc.getByRole("button")).toHaveText(["Intro", "Details"]);
  await toc.getByRole("button", { name: "Intro" }).click();
  await page.keyboard.type("A ");
  await expect(toc.getByRole("button")).toHaveText(["A Intro", "Details"]);
});

test("a link card opens its item; an empty bookmark takes a link and shows it", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const target = await createItem(page, { type: "page", name: `Target ${token}.dpage` });
  const id = await openNext(page, {
    l: voidOf("l", "InternalLink", "internal-link", 0, { linkedId: target, title: "Old name" }),
    gone: voidOf("gone", "InternalLink", "internal-link", 1, { linkedId: "gone00000000001", title: "Deleted page" }),
    b: voidOf("b", "Bookmark", "bookmark", 2, { url: "", fetched: false, error: false }),
  });
  await expect(page.getByRole("link", { name: "Deleted page (not available)" })).toBeVisible();
  await page.getByRole("button", { name: "Add a link" }).click();
  const dialog = page.getByRole("dialog", { name: "Add Link" });
  await dialog.getByRole("textbox", { name: "Paste a link..." }).fill("example.com/docs/getting-started");
  await dialog.getByRole("button", { name: "Create bookmark" }).click();
  await expect(page.getByTestId("bookmark-block")).toContainText("Getting Started");
  await expect.poll(async () => (await stored(page, id))[2]?.value[0]?.props?.url).toBe("https://example.com/docs/getting-started");

  await page.getByRole("link", { name: `Open Target ${token}` }).click();
  await expect(page).toHaveURL(new RegExp(`/i/${target}`));
});

test("an embedded page and task list show as cards, a task is completed inline, display switches are stored, and Remove keeps the item", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const target = await createItem(page, { type: "page", name: `Embed target ${token}.dpage` });
  const list = await createList(page, `Embed list ${token}.tasks`);
  await createTask(page, { list, title: `Inline task ${token}` });
  const id = await openNext(page, {
    e1: voidOf("e1", "ItemEmbed", "item-embed", 0, { itemId: target, display: "card" }),
    e2: voidOf("e2", "ItemEmbed", "item-embed", 1, { itemId: list, display: "card" }),
    p: text("p", "Paragraph", 2, "end"),
  });
  const page1 = page.getByRole("region", { name: `Embedded Embed target ${token}` });
  await expect(page1).toBeVisible();
  const embed = page.getByTestId("task-list-embed");
  await expect(embed).toContainText(`Inline task ${token}`);
  await embed.getByRole("checkbox", { name: new RegExp(`Complete .Inline task ${token}`) }).click();
  await expect.poll(async () => (await tasksNamed(page, `Inline task ${token}`))[0]?.completed, { timeout: 15_000 }).toBe(true);
  await expect(embed).toContainText("1 done");

  await page1.getByRole("button", { name: "Show as a link" }).click();
  await expect.poll(async () => (await stored(page, id))[0]?.value[0]?.props?.display).toBe("inline");
  await page1.getByRole("button", { name: "Remove the embed (the item stays)" }).click();
  await expect.poll(async () => (await stored(page, id)).map((b) => b.type)).toEqual(["ItemEmbed", "Paragraph"]);
  const { token: auth } = await session(page);
  const response = await page.request.get(`/api/collections/items/records/${target}`, { headers: { Authorization: auth } });
  expect(((await response.json()) as { deleted: string }).deleted).toBe("");
});

test("an older page's Pdf block opens as an inline file", async ({ page }) => {
  await openNext(page, { p: voidOf("p", "Pdf", "pdf", 0, { src: "https://example.invalid/spec.pdf", name: "spec.pdf", size: 10, viewMode: "inline" }) });
  await expect(page.getByTestId("item-embed-inline-file")).toBeVisible();
});

test('removing the last embed of an item offers "Delete file too", and an item embedded elsewhere is not offered', async ({ page }) => {
  await openSignedIn(page, "/drive");
  const lonely = await createItem(page, { type: "page", name: `Lonely ${token}.dpage` });
  const shared = await createItem(page, { type: "page", name: `Shared ${token}.dpage` });
  await createItem(page, { type: "page", name: `Elsewhere ${token}.dpage`, doc: { e: voidOf("e", "ItemEmbed", "item-embed", 0, { itemId: shared, display: "card" }) } });
  const id = await openNext(page, {
    e1: voidOf("e1", "ItemEmbed", "item-embed", 0, { itemId: lonely, display: "card" }),
    e2: voidOf("e2", "ItemEmbed", "item-embed", 1, { itemId: shared, display: "card" }),
    p: text("p", "Paragraph", 2, "end"),
  });
  const { token: auth } = await session(page);
  const deleted = async (item: string) => ((await (await page.request.get(`/api/collections/items/records/${item}`, { headers: { Authorization: auth } })).json()) as { deleted: string }).deleted;

  await page.getByRole("region", { name: `Embedded Lonely ${token}` }).getByRole("button", { name: "Remove the embed (the item stays)" }).click();
  const offer = page.getByRole("button", { name: "Delete file too" });
  await expect(offer).toBeVisible({ timeout: 15_000 });
  await offer.click();
  await expect(page.getByTestId("toast").filter({ hasText: `Moved “Lonely ${token}.dpage” to the trash` })).toBeVisible();
  await expect.poll(() => deleted(lonely), { timeout: 15_000 }).not.toBe("");

  const asked = page.waitForResponse((response) => response.url().includes(`/api/items/${shared}/backlinks?except=${id}`));
  await page.getByRole("region", { name: `Embedded Shared ${token}` }).getByRole("button", { name: "Remove the embed (the item stays)" }).click();
  await asked;
  await expect(offer).toHaveCount(0);
  await expect.poll(async () => (await stored(page, id)).map((b) => b.type)).toEqual(["Paragraph"]);
  expect(await deleted(shared)).toBe("");
});
