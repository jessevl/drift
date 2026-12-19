/**
 * @file pages-page-end-and-mentions.spec.ts
 * @description End-to-end tests of long pages and of links, at 1440x900: writing at the end of the 3,100-word essay (a click in a paragraph, Ctrl+End, Enter, typing; a paste then typing; Ctrl+End at once after clicking the page in the tree) keeps the caret's line clear of the status line floating over the stage's foot, and Ctrl+End scrolls to the page's true end. The `@` list keeps filtering across a space (`@Home network`), Enter links the match, and the list closes after two spaces or a whole word without a match. The `@` list names items and task lists without file extensions. A web paste keeps a picture from the web as an image block with its address. A version's long name wraps in the Versions panel and the Compare header.
 */
import { expect, test, type Page } from "@playwright/test";
import { cleanUp, createItem, docOf, essayDoc, expectCaretInBlock, session, uniqueToken, PAGE_BLOCKS } from "./page-helpers";
import { createList, createTask } from "./tasks-helpers";
import { openSignedIn } from "./test-config";

test.use({ viewport: { width: 1440, height: 900 } });

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  if (!page.isClosed()) await cleanUp(page, token);
});

/** Where the caret's line is against the chrome at the stage's foot (the highest drawn one, or the window's bottom), and how far the page is scrolled. */
async function caretAgainstFoot(page: Page): Promise<{ clear: number; atEnd: boolean; scrollTop: number; max: number }> {
  return page.evaluate(() => {
    const selection = window.getSelection();
    let bottom = Number.POSITIVE_INFINITY;
    if (selection?.focusNode) {
      const range = document.createRange();
      range.setStart(selection.focusNode, selection.focusOffset);
      const rect = range.getClientRects()[0];
      const element = selection.focusNode.nodeType === Node.ELEMENT_NODE ? (selection.focusNode as Element) : selection.focusNode.parentElement;
      bottom = rect && rect.height > 0 ? rect.bottom : (element?.getBoundingClientRect().bottom ?? bottom);
    }
    let floor = window.visualViewport ? window.visualViewport.offsetTop + window.visualViewport.height : window.innerHeight;
    for (const chrome of document.querySelectorAll("[data-stage-status], .fr-tabs, [data-floating-foot]")) {
      const box = chrome.getBoundingClientRect();
      if (box.height > 0 && box.top > window.innerHeight / 2) floor = Math.min(floor, box.top);
    }
    const scroller = document.querySelector<HTMLElement>("[data-page-scroll]");
    const max = scroller ? scroller.scrollHeight - scroller.clientHeight : 0;
    const scrollTop = scroller?.scrollTop ?? 0;
    return { clear: Math.round(floor - bottom), atEnd: scrollTop >= max - 2, scrollTop: Math.round(scrollTop), max };
  });
}

/** An essay: 62 sections, about 3,100 words. */
async function openEssay(page: Page, name: string): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `${name}.dpage`, doc: essayDoc(62) });
  await page.goto(`/i/${id}`);
  await expect(page.locator(PAGE_BLOCKS).nth(3)).toBeVisible({ timeout: 15_000 });
  return id;
}

test.describe("the caret stays clear of the status line at the end of a long page", () => {
  test("a click in a paragraph, Ctrl+End, Enter, typing", async ({ page }) => {
    test.setTimeout(60_000);
    await openEssay(page, `Caret end ${token}`);
    await page.locator(PAGE_BLOCKS).nth(3).click();
    await expectCaretInBlock(page);
    await page.keyboard.press("Control+End");
    await expect.poll(() => caretAgainstFoot(page), { timeout: 5000 }).toMatchObject({ atEnd: true });
    await expect.poll(async () => (await caretAgainstFoot(page)).clear, { timeout: 3000 }).toBeGreaterThanOrEqual(16);
    await page.keyboard.press("Enter");
    await page.keyboard.type("abc def", { delay: 22 });
    await expect.poll(async () => (await caretAgainstFoot(page)).clear, { timeout: 3000 }).toBeGreaterThanOrEqual(16);
    for (let line = 0; line < 8; line++) {
      await page.keyboard.press("Enter");
      await page.keyboard.type(`line ${line}`, { delay: 22 });
    }
    await expect.poll(async () => (await caretAgainstFoot(page)).clear, { timeout: 3000 }).toBeGreaterThanOrEqual(16);
  });

  test("a paste of 30 paragraphs at the end, then typing", async ({ page, context, browserName }) => {
    test.skip(browserName !== "chromium", "clipboard permissions are Chromium's");
    test.setTimeout(60_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openEssay(page, `Caret paste ${token}`);
    await page.locator(PAGE_BLOCKS).nth(3).click();
    await expectCaretInBlock(page);
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Enter");
    const markdown = Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1} of the pasted notes with **bold ${i}** and some more words.`).join("\n\n");
    await page.evaluate((text) => navigator.clipboard.writeText(text), markdown);
    await page.keyboard.press("Control+v");
    await expect(page.getByText("Paragraph 30 of the pasted")).toBeAttached();
    await page.keyboard.type("abc def", { delay: 22 });
    await expect.poll(async () => (await caretAgainstFoot(page)).clear, { timeout: 3000 }).toBeGreaterThanOrEqual(16);
  });

  test("Ctrl+End at once after clicking the page in the tree scrolls to the true end", async ({ page }) => {
    test.setTimeout(60_000);
    await openSignedIn(page, "/drive");
    const name = `Caret tree ${token}`;
    await createItem(page, { type: "page", name: `${name}.dpage`, doc: essayDoc(62) });
    await page.goto("/pages");
    await page.getByRole("tree", { name: "Pages" }).getByText(name, { exact: true }).click();
    await page.keyboard.press("Control+End");
    await expect.poll(() => caretAgainstFoot(page), { timeout: 10_000 }).toMatchObject({ atEnd: true });
    await expect.poll(async () => (await caretAgainstFoot(page)).clear, { timeout: 3000 }).toBeGreaterThanOrEqual(16);
    await page.keyboard.press("Enter");
    await page.keyboard.type("after the end", { delay: 22 });
    await expect.poll(async () => (await caretAgainstFoot(page)).clear, { timeout: 3000 }).toBeGreaterThanOrEqual(16);
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("typing new lines at the end of a long page keeps the caret above the format bar", async ({ page }) => {
    test.setTimeout(60_000);
    await openEssay(page, `Caret phone ${token}`);
    const last = page.locator(PAGE_BLOCKS).last();
    await last.scrollIntoViewIfNeeded();
    await last.tap();
    await expectCaretInBlock(page);
    await page.keyboard.press("End");
    for (let line = 0; line < 10; line++) {
      await page.keyboard.press("Enter");
      await page.keyboard.type(`phone line ${line}`, { delay: 22 });
    }
    await expect.poll(async () => (await caretAgainstFoot(page)).clear, { timeout: 3000 }).toBeGreaterThanOrEqual(16);
  });
});

/** A page with an empty first line, the caret in it. */
async function openBlankPage(page: Page, name: string): Promise<string> {
  const id = await createItem(page, { type: "page", name: `${name}.dpage` });
  await page.goto(`/i/${id}`);
  const surface = page.getByTestId("page-editor-surface");
  await expect(surface).toBeVisible({ timeout: 15_000 });
  await page.locator(PAGE_BLOCKS).first().click();
  await expectCaretInBlock(page);
  return id;
}

test.describe("the @ list across spaces", () => {
  test("`@Home network` keeps the list open past the space and Enter links the page", async ({ page }) => {
    test.setTimeout(60_000);
    await openSignedIn(page, "/drive");
    const target = await createItem(page, { type: "page", name: `Home network ${token}.dpage` });
    const id = await openBlankPage(page, `At space ${token}`);
    await page.keyboard.type(`See @Home network ${token}`, { delay: 40 });
    const list = page.getByRole("listbox", { name: "Matching items" });
    await expect(list).toBeVisible();
    await expect(list.getByRole("option").first()).toContainText(`Home network ${token}`);
    await page.keyboard.press("Enter");
    await expect(list).toBeHidden();
    const link = page.getByTestId("page-editor-surface").locator(`a[href*="${target}"]`);
    await expect(link).toHaveText(`Home network ${token}`);
    await expect(page.locator(PAGE_BLOCKS)).toHaveCount(1);
    await expect.poll(() => docOf(page, id), { timeout: 10_000 }).toContain(target);
  });

  test("two spaces in a row, or a whole word without a match, close the list and keep the text", async ({ page }) => {
    test.setTimeout(60_000);
    await openSignedIn(page, "/drive");
    await openBlankPage(page, `At close ${token}`);
    const list = page.getByRole("listbox", { name: /items/ });
    await page.keyboard.type("Mail @zzqv", { delay: 40 });
    await expect(list).toBeVisible();
    await page.keyboard.type(" nothing ", { delay: 40 });
    await expect(list).toBeHidden({ timeout: 5000 });
    await page.keyboard.type("more @", { delay: 40 });
    await expect(list).toBeVisible();
    await page.keyboard.type("Home  ", { delay: 40 });
    await expect(list).toBeHidden();
    await expect(page.locator(PAGE_BLOCKS).first()).toContainText("Mail @zzqv nothing more @Home");
  });
});

test("the @ list names a subpage's place and a task's list without file extensions", async ({ page }) => {
  test.setTimeout(60_000);
  await openSignedIn(page, "/drive");
  const list = await createList(page, `Website relaunch ${token}.dtasks`);
  await createTask(page, { list, title: `Relaunch checklist ${token}` });
  // A subpage: Pancakes becomes a page folder, named like its page.
  const parentId = await createItem(page, { type: "page", name: `Pancakes ${token}.dpage` });
  await page.goto(`/i/${parentId}`);
  await page.locator("[data-docked-bar]").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Add subpage" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Untitled");
  await page.getByLabel("Page title").fill(`Batter steps ${token}`);
  await page.keyboard.press("Enter");
  const { token: auth } = await session(page);
  // The subpage reaches the server (and its name search) a moment later.
  await expect
    .poll(async () => {
      const response = await page.request.get("/api/collections/items/records", { headers: { Authorization: auth }, params: { filter: `name = 'Batter steps ${token}.dpage'`, fields: "id" } });
      return ((await response.json()) as { items: unknown[] }).items.length;
    }, { timeout: 15_000 })
    .toBe(1);
  await openBlankPage(page, `At names ${token}`);
  await page.keyboard.type(`@Batter steps ${token}`, { delay: 40 });
  const items = page.getByRole("listbox", { name: "Matching items" });
  await expect(items.getByRole("option").first()).toContainText(`Pancakes ${token}`);
  await expect(items).not.toContainText(".dpage");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await page.keyboard.type(`@Relaunch checklist ${token}`, { delay: 40 });
  await expect(page.getByRole("group", { name: "Tasks" })).toContainText(`Task · Website relaunch ${token}`);
  await expect(page.getByRole("listbox", { name: "Matching items" })).not.toContainText(".dtasks");
});

/** A web page: an article with headings, lists, a table, code, a script and, last, a picture from the web inside a paragraph. */
const ARTICLE = `<article><h1>The Web, Slowly</h1><p class="byline" style="color:#888;font-family:Georgia">By <a href="https://example.org/author">A. Writer</a> &middot; 12 Dec 2026</p><p>Opening paragraph with <strong>strong</strong>, <em>emphasis</em> and a <a href="https://example.org/x">link</a>.</p><h2>Why it matters</h2><ul><li>First point</li><li>Second point<ul><li>Nested point</li></ul></li></ul><ol><li>Step one</li><li>Step two</li></ol><blockquote><p>A quoted line.</p></blockquote><table><thead><tr><th>Year</th><th>Event</th></tr></thead><tbody><tr><td>1945</td><td>Memex</td></tr><tr><td>1971</td><td>Email</td></tr></tbody></table><pre><code>npm install slow-web</code></pre><script>alert(1)</script><p><img src="https://example.org/pic.png" alt="a picture"></p></article>`;

test.describe("a web paste keeps a picture from the web as an image block that points at its address", () => {
  for (const { name, html } of [
    { name: "an article", html: ARTICLE },
    { name: "a paragraph and a picture", html: `<p>Before the picture</p><p><a href="https://example.org/"><img src="https://example.org/pic.png" alt="a picture"></a></p><p>After it</p>` },
  ]) {
    test(name, async ({ page, context, browserName }) => {
      test.skip(browserName !== "chromium", "clipboard permissions are Chromium's");
      test.setTimeout(60_000);
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await openSignedIn(page, "/drive");
      const id = await openBlankPage(page, `Web paste ${token}`);
      await page.evaluate(async (h) => navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([h], { type: "text/html" }), "text/plain": new Blob(["The Web, Slowly"], { type: "text/plain" }) })]), html);
      await page.keyboard.press("Control+v");
      await expect
        .poll(async () => {
          const doc = JSON.parse(await docOf(page, id)) as Record<string, { type: string; value: Array<{ props?: { src?: string } }> }> | null;
          return Object.values(doc ?? {}).filter((block) => block.type === "Image").map((block) => block.value[0]?.props?.src);
        }, { timeout: 10_000 })
        .toEqual(["https://example.org/pic.png"]);
      const text = await page.getByTestId("page-editor-surface").innerText();
      expect(text).toContain(name === "an article" ? "Opening paragraph with" : "After it");
    });
  }
});

test("a version's long name is shown whole: its chip in the narrow panel and the Compare header wrap instead of cutting it off", async ({ page }) => {
  test.setTimeout(60_000);
  await openSignedIn(page, "/drive");
  const paragraph = (text: string) => ({ p: { id: "p", type: "Paragraph", meta: { order: 0, depth: 0 }, value: [{ id: "pe", type: "paragraph", children: [{ text }], props: { nodeType: "block" } }] } });
  const id = await createItem(page, { type: "page", name: `Long version ${token}.dpage`, doc: paragraph("First words.") });
  const { token: auth } = await session(page);
  const label = "Saved Dec 12, 04:25 PM before the long review of the second chapter";
  expect((await page.request.post(`/api/items/${id}/versions`, { headers: { Authorization: auth }, data: { label } })).ok()).toBe(true);
  await page.request.patch(`/api/collections/items/records/${id}`, { headers: { Authorization: auth }, data: { doc: paragraph("First words, changed.") } });
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toContainText("changed", { timeout: 15_000 });
  const show = page.getByRole("button", { name: "Show side panel" });
  if (await show.count()) await show.first().click();
  await page.getByRole("button", { name: /^All versions/ }).click();
  const chip = page.locator('[data-testid="page-version-row"][data-version-kind="named"]').getByText(label, { exact: true });
  await expect(chip).toBeVisible();
  expect(await chip.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.getByRole("button", { name: /^Compare the version/ }).last().click();
  const header = page.getByTestId("page-compare").getByText(label, { exact: false }).first();
  await expect(header).toBeVisible({ timeout: 15_000 });
  expect(await header.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && /\d\d:\d\d$/.test(el.textContent ?? ""))).toBe(true);
});
