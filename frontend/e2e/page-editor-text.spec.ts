/**
 * @file page-editor-text.spec.ts
 * @description The page editor with text inside blocks, and its link tools: inline
 * Markdown marks, the format bar and its colour menu, Cmd/Ctrl+K and a link's card (Open, Edit link, Remove link), a plain click on
 * a page link, the `@` and `[[` picker (inline links with the next keys after them, a link card on an empty line, closing rules),
 * markdown words at a line's start (`# `, `--- `), the `#` tag list, Ctrl+A in two steps and Ctrl+Home/End, and on a phone a tap on a link and the `@` sheet.
 */
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem, docOf, expectCaretInBlock, recordOf, uniqueToken } from "./page-helpers";
import { createList, createTask } from "./tasks-helpers";

test.setTimeout(90_000);

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

const para = (id: string, order: number, children: unknown[]) => ({ id, type: "Paragraph", meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: "paragraph", children, props: { nodeType: "block" } }] });
const link = (url: string, text: string) => ({ id: "l", type: "link", props: { url, target: "_self", rel: "noopener noreferrer", title: "", nodeType: "inline" }, children: [{ text }] });

async function openNext(page: Page, name: string, doc?: Record<string, unknown>): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `${name} ${token}.dpage`, ...(doc ? { doc } : {}) });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  return id;
}

async function startTyping(page: Page): Promise<void> {
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
}

/** Selects `count` characters before the caret with Shift+ArrowLeft. */
async function selectBack(page: Page, count: number): Promise<void> {
  await page.keyboard.down("Shift");
  for (let i = 0; i < count; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.up("Shift");
}

const editor = (page: Page) => page.getByTestId("page-editor");
const picker = (page: Page) => page.getByRole("dialog", { name: "Link to an item or task" });

test.describe("marks and the format bar", () => {
  test("**bold**, *italic*, ~~strike~~ and `code` become marks when the word ends, and the next letters are plain", async ({ page }) => {
    const id = await openNext(page, "Marks");
    await startTyping(page);
    await page.keyboard.type("a **bold** b *it*, ~~gone~~ and `x()`.", { delay: 15 });
    await expect(editor(page).locator("strong")).toHaveText("bold");
    await expect(editor(page).locator("em")).toHaveText("it");
    await expect(editor(page).locator("s")).toHaveText("gone");
    await expect(editor(page).locator("code")).toHaveText("x()");
    await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toMatch(/\{"text":"bold","bold":true\}|\{"bold":true,"text":"bold"\}/);
    expect(await docOf(page, id)).toContain('{"text":" b "}');
  });

  test("the format bar shows over a selection, sets marks, colours and a link, and Cmd/Ctrl+K edits it", async ({ page }) => {
    const id = await openNext(page, "Bar");
    await startTyping(page);
    await page.keyboard.type("one two three", { delay: 10 });
    await expect(page.getByTestId("format-bar")).toHaveCount(0);
    await selectBack(page, 5);
    const bar = page.getByRole("toolbar", { name: "Format text" });
    await expect(bar).toBeVisible();
    await expect.poll(() => bar.getByRole("button").evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label")))).toEqual(["Bold", "Italic", "Underline", "Strikethrough", "Code", "Link", "Highlight"]);
    await bar.getByRole("button", { name: "Bold" }).click();
    await expect(editor(page).locator("strong")).toHaveText("three");
    await expect(bar.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");
    await bar.getByRole("button", { name: "Highlight" }).click();
    const colours = page.getByRole("group", { name: "Highlight and text color" });
    await colours.getByRole("button", { name: "Highlight Yellow" }).click();
    await expect(editor(page).locator(".en-highlight")).toHaveText("three");
    await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain('"highlight":{"backgroundColor"');
    await bar.getByRole("button", { name: "Highlight" }).click();
    await colours.getByRole("button", { name: "Text color" }).click();
    await colours.getByRole("button", { name: "Text Blue" }).click();
    await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain("var(--hue-blue-ink)");

    // Cmd/Ctrl+K: the link field over the selection; Enter links it.
    await page.keyboard.press("Control+k");
    const field = page.getByRole("dialog", { name: "Add a link" }).getByRole("textbox", { name: "Link address" });
    await expect(field).toBeFocused();
    await field.fill("example.org/docs");
    await field.press("Enter");
    await expect(editor(page).getByRole("link", { name: "three" })).toHaveAttribute("href", "https://example.org/docs");
    await page.keyboard.type(" four", { delay: 10 });
    await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain('"url":"https://example.org/docs"');
    // The link as it is stored (the order of its keys in the saved JSON varies).
    const linkProps = (await docOf(page, id)).match(/"props":\{[^{}]*"url":"https:\/\/example\.org\/docs"[^{}]*\}/)?.[0] ?? "";
    expect(linkProps).toContain('"target":"_self"');

    // The link's card: Edit link changes the address, Remove link keeps the text.
    await editor(page).getByRole("link", { name: "three" }).hover();
    const card = page.getByTestId("link-card");
    await expect(card).toContainText("example.org");
    await card.getByRole("button", { name: "Edit link" }).click();
    const edit = page.getByRole("dialog", { name: "Edit link" }).getByRole("textbox", { name: "Link address" });
    await edit.fill("https://example.com/");
    await edit.press("Enter");
    await expect(editor(page).getByRole("link", { name: "three" })).toHaveAttribute("href", "https://example.com/");
    await editor(page).getByRole("link", { name: "three" }).hover();
    await card.getByRole("button", { name: "Remove link" }).click();
    await expect(editor(page).getByRole("link")).toHaveCount(0);
    await expect(editor(page)).toContainText("one two three four");
  });

  test("a web address pasted over selected text links it", async ({ page }) => {
    const id = await openNext(page, "Url paste");
    await startTyping(page);
    await page.keyboard.type("read the docs", { delay: 10 });
    await selectBack(page, 4);
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "https://example.org/docs");
      document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(editor(page).getByRole("link", { name: "docs" })).toHaveAttribute("href", "https://example.org/docs");
    await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain('"url":"https://example.org/docs"');
  });
});

test("a plain click on a page link opens the page; a click beside it only places the caret", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const target = await createItem(page, { type: "page", name: `Target ${token}.dpage`, doc: { t: para("t", 0, [{ text: "I am the target." }]) } });
  const id = await openNext(page, "Source", { b0: para("b0", 0, [{ text: "See " }, link(`/i/${target}`, "the target page"), { text: " for the details, written some way along the line." }]) });
  const anchor = editor(page).getByRole("link", { name: "the target page" });
  expect(await anchor.evaluate((el) => getComputedStyle(el).cursor)).toBe("pointer");
  await editor(page).getByText("for the details").click();
  await expect(page).toHaveURL(new RegExp(`/i/${id}`));
  await anchor.click();
  await expect(page).toHaveURL(new RegExp(`/i/${target}`));
  await expect(page.getByText("I am the target.")).toBeVisible();
});

test.describe("the @ and [[ link picker", () => {
  test("letters after @ filter, Enter links inline, and keys typed at once land after the link", async ({ page }) => {
    const target = await (async () => {
      await openSignedIn(page, "/drive");
      return createItem(page, { type: "page", name: `Quotes ${token}.dpage` });
    })();
    await createItem(page, { type: "page", name: `Zebra ${token}.dpage` });
    const id = await openNext(page, "Host");
    await startTyping(page);
    await page.keyboard.type("See @Quo", { delay: 15 });
    await expect(picker(page)).toBeVisible();
    await page.keyboard.type(`tes ${token}`, { delay: 15 });
    await expect(picker(page).getByRole("option", { name: new RegExp(`Quotes ${token}`) }).first()).toBeVisible();
    await expect(picker(page).getByRole("option", { name: /Zebra/ })).toHaveCount(0);
    await page.keyboard.press("Enter");
    await page.keyboard.type("XYZ", { delay: 5 });
    await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toMatch(new RegExp(`See [\\s\\S]*/i/${target}[\\s\\S]*XYZ`));
    const doc = await docOf(page, id);
    expect(doc).toContain(`"text":"Quotes ${token}"`);
    expect(doc).not.toContain("@");
    expect(doc).not.toContain("internal-link");
  });

  test("a task links inline as text, and the next keys land after it", async ({ page }) => {
    await openSignedIn(page, "/drive");
    const list = await createList(page, `${token} list.dtasks`);
    const task = await createTask(page, { list, title: `Call ${token} plumber`, completed: false });
    const id = await openNext(page, "Task link");
    await startTyping(page);
    await page.keyboard.type(`Remember @${token}`, { delay: 15 });
    const option = page.getByRole("option").filter({ hasText: `Call ${token} plumber` }).first();
    await expect(option).toBeVisible({ timeout: 15_000 });
    await option.click();
    await page.keyboard.type("XYZ", { delay: 5 });
    await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toMatch(new RegExp(`Remember [\\s\\S]*/i/${task}[\\s\\S]*XYZ`));
  });

  test("@ on an empty line makes it a link card, and the caret goes to the line under it", async ({ page }) => {
    await openSignedIn(page, "/drive");
    const target = await createItem(page, { type: "page", name: `Card ${token}.dpage` });
    const id = await openNext(page, "Card host");
    await startTyping(page);
    await page.keyboard.type(`@Card ${token}`, { delay: 15 });
    await expect(picker(page).getByRole("option", { name: new RegExp(`Card ${token}`) }).first()).toBeVisible();
    await page.keyboard.press("Enter");
    await page.keyboard.type("after", { delay: 10 });
    await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain(`"linkedId":"${target}"`);
    const doc = JSON.parse(await docOf(page, id)) as Record<string, { type: string; meta: { order: number }; value: Array<{ type: string; props: Record<string, unknown>; children: Array<{ text: string }> }> }>;
    const ordered = Object.values(doc).sort((a, b) => a.meta.order - b.meta.order);
    expect(ordered.map((b) => b.type)).toEqual(["InternalLink", "Paragraph"]);
    expect(ordered[0]?.value[0]).toMatchObject({ type: "internal-link", props: { nodeType: "void", linkedId: target, title: `Card ${token}.dpage` } });
    expect(ordered[1]?.value[0]?.children[0]?.text).toBe("after");
  });

  test("[[ opens the picker without leaving the brackets; Escape, two spaces or a word without a match close it", async ({ page }) => {
    await openNext(page, "Brackets");
    await startTyping(page);
    await page.keyboard.type("see [[");
    await expect(picker(page)).toBeVisible();
    await expect(editor(page)).toContainText("see [[");
    await page.keyboard.press("Escape");
    await expect(picker(page)).toHaveCount(0);
    await page.keyboard.type(" Mail @zzqv", { delay: 30 });
    await expect(picker(page)).toBeVisible();
    await page.keyboard.type(" nothing ", { delay: 30 });
    await expect(picker(page)).toBeHidden({ timeout: 5000 });
    await page.keyboard.type("more @", { delay: 30 });
    await expect(picker(page)).toBeVisible();
    await page.keyboard.type("Home  ", { delay: 30 });
    await expect(picker(page)).toBeHidden();
    await page.keyboard.type("x @ab", { delay: 30 });
    await expect(picker(page)).toBeVisible();
    for (let i = 0; i < 3; i++) await page.keyboard.press("Backspace");
    await expect(picker(page)).toHaveCount(0);
    await expect(editor(page)).toContainText("see [[ Mail @zzqv nothing more @Home  x ");
  });
});

test("a markdown word typed at the start of a line with text turns it into that block and keeps the text", async ({ page }) => {
  const id = await openNext(page, "Words", { a: para("a", 0, [{ text: "Hello" }]), b: para("b", 1, [{ text: "World" }]) });
  await editor(page).getByText("Hello").click();
  await page.keyboard.press("Home");
  await page.keyboard.type("# ", { delay: 30 });
  await expect(editor(page).locator('[data-block-type="HeadingOne"]')).toHaveText("Hello");
  await editor(page).getByText("World").click();
  await page.keyboard.press("Home");
  await page.keyboard.type("--- X", { delay: 30 });
  await expect(editor(page).locator('[data-block-type="Divider"]')).toHaveCount(1);
  await expect(editor(page).locator('[data-block-type="Paragraph"]')).toHaveText("XWorld");
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain('"text":"XWorld"');
  const doc = await docOf(page, id);
  expect(doc).toContain('"type":"HeadingOne"');
  expect(doc).not.toContain("# Hello");
});

test("typing # offers tags, and Enter adds one to the page and removes the typed text", async ({ page }) => {
  const id = await openNext(page, "Tags");
  await startTyping(page);
  const tag = `tg${token.slice(-6)}`;
  await page.keyboard.type(`note #${tag}`);
  const list = page.getByTestId("inline-tag-picker");
  await expect(list.getByRole("option", { name: /Create/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect.poll(async () => JSON.stringify((await recordOf(page, id, "tags")).tags), { timeout: 15_000 }).toContain(tag);
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain('"text":"note "');
  expect(await docOf(page, id)).not.toContain("#");
});

test("Ctrl+A selects the line's text first and the whole page next; Ctrl+Home and Ctrl+End go to the first and last text block", async ({ page }) => {
  await openNext(page, "Keys", { a: para("a", 0, [{ text: "First line" }]), b: para("b", 1, [{ text: "Middle line" }]), c: para("c", 2, [{ text: "Last line" }]) });
  await editor(page).getByText("Middle line").click();
  await page.keyboard.press("Control+a");
  expect(await page.evaluate(() => String(window.getSelection()))).toBe("Middle line");
  await page.keyboard.press("Control+a");
  expect(await page.evaluate(() => String(window.getSelection()).replace(/\n+/g, "|"))).toBe("First line|Middle line|Last line");
  const caret = () =>
    page.evaluate(() => {
      const sel = window.getSelection();
      const node = sel?.anchorNode;
      const block = (node instanceof Element ? node : node?.parentElement)?.closest("[data-yoopta-block]");
      return { text: (block?.textContent ?? "").replace(/\uFEFF/g, ""), offset: sel?.anchorOffset ?? -1, collapsed: sel?.isCollapsed };
    });
  await page.keyboard.press("Control+Home");
  await expect.poll(caret, { timeout: 3000 }).toMatchObject({ text: "First line", offset: 0, collapsed: true });
  await page.keyboard.press("Control+End");
  await expect.poll(caret, { timeout: 3000 }).toMatchObject({ text: "Last line", offset: "Last line".length });
  await page.keyboard.press("Meta+ArrowUp");
  await expect.poll(caret, { timeout: 3000 }).toMatchObject({ text: "First line", offset: 0 });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a tap on an inline link shows its card; Open follows it", async ({ page }) => {
    await openSignedIn(page, "/drive");
    const target = await createItem(page, { type: "page", name: `Target ${token}.dpage` });
    await openNext(page, "Phone host", { a: para("a", 0, [{ text: "See " }, link(`/i/${target}`, "the target"), { text: " now" }]) });
    await page.getByRole("link", { name: "the target" }).tap();
    const card = page.getByTestId("link-card");
    await expect(card).toContainText(`Target ${token}`);
    await expect(card.getByRole("button", { name: "Copy link" })).toBeVisible();
    await expect(card.getByRole("button", { name: "Edit link" })).toBeVisible();
    await card.getByRole("button", { name: "Open" }).tap();
    await expect(page).toHaveURL(new RegExp(`/i/${target}`));
  });

  test("@ opens the picker sheet with its own field, and the pick links inline", async ({ page }) => {
    await openSignedIn(page, "/drive");
    const target = await createItem(page, { type: "page", name: `Sheet ${token}.dpage` });
    const id = await openNext(page, "Phone at", { a: para("a", 0, [{ text: "Hello" }]) });
    await editor(page).getByText("Hello").tap();
    await page.keyboard.press("End");
    await page.keyboard.type(" @");
    await expect(picker(page)).toBeVisible();
    await page.keyboard.type(`Sheet ${token}`);
    await picker(page).getByRole("option", { name: new RegExp(`Sheet ${token}`) }).first().tap();
    await expect(picker(page)).toHaveCount(0);
    await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toMatch(new RegExp(`Hello [\\s\\S]*/i/${target}`));
    expect(await docOf(page, id)).not.toContain("@");
  });
});
