/**
 * @file pages-save-and-versions.spec.ts
 * @description End-to-end tests of the page editor: typing straight after a big Markdown paste keeps up (each key timed from its keydown to the second frame after the first DOM change it gets, in order); Ctrl+End or Ctrl+Home pressed at once after clicking a long page in the tree puts the caret at the page's end or start, scrolled into view, with the letters typed meanwhile; a line typed just before leaving (another address, closing the tab, another page in the app) is kept, also while the browser's background tasks wait.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { cleanUp, createItem, docOf, essayDoc, expectCaretInBlock, session, uniqueToken, PAGE_BLOCKS } from "./page-helpers";
import { openSignedIn } from "./test-config";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  // The tab-closing test closes this page and cleans up from its new one.
  if (!page.isClosed()) await cleanUp(page, token);
});

type Block = { type: string; meta: { order: number }; value: Array<{ children?: Array<{ text?: string }> }> };

/** The stored blocks as [type, text], in order. */
async function storedTypes(page: Page, id: string): Promise<Array<[string, string]>> {
  const doc = JSON.parse(await docOf(page, id)) as Record<string, Block> | null;
  return Object.values(doc ?? {})
    .filter((block) => typeof block?.meta?.order === "number")
    .sort((a, b) => a.meta.order - b.meta.order)
    .map((block) => [block.type, block.value.flatMap((node) => node.children ?? []).map((leaf) => leaf.text ?? "").join("")]);
}

/** Markdown: 30 paragraphs with headings, a list, bold and links. */
const MARKDOWN = Array.from({ length: 30 }, (_, i) =>
  i % 10 === 0 ? `## Heading ${i / 10 + 1}` : i % 10 === 5 ? `- list item ${i}\n- second item ${i}` : `Paragraph ${i} with **bold** and a [link](https://example.com) inside.`,
).join("\n\n");

/**
 * Types `text` at 22 ms a key and times each key from its keydown to two frames after the first DOM change
 * that follows it, the changes taken in order (so keys drawn together in one change make the later keys wait for later changes).
 */
async function typeTimed(page: Page, text: string): Promise<number[]> {
  await page.evaluate(() => {
    const queue: Array<{ t: number; m?: number; done?: number }> = [];
    (window as unknown as { __keys: typeof queue }).__keys = queue;
    addEventListener("keydown", (event) => event.key.length === 1 && queue.push({ t: performance.now() }), true);
    new MutationObserver(() => {
      const key = queue.find((entry) => entry.m === undefined);
      if (!key) return;
      key.m = performance.now();
      requestAnimationFrame(() => requestAnimationFrame(() => (key.done = performance.now())));
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await page.keyboard.type(text, { delay: 22 });
  await page.waitForFunction(() => (window as unknown as { __keys: Array<{ done?: number }> }).__keys.every((key) => key.done !== undefined), undefined, { timeout: 8000 }).catch(() => undefined);
  return page.evaluate(() => (window as unknown as { __keys: Array<{ t: number; done?: number }> }).__keys.map((key) => (key.done ?? Number.POSITIVE_INFINITY) - key.t));
}

test("typing straight after pasting 30 Markdown paragraphs at the end of a long page keeps up: first key under 100 ms, median under 50", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "clipboard permissions are Chromium's");
  test.setTimeout(90_000);
  await openSignedIn(page, "/drive");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await createItem(page, { type: "page", name: `Paste type ${token}.dpage`, doc: essayDoc(22) });
  await page.goto(`/i/${id}`);
  await expect(page.locator(PAGE_BLOCKS)).toHaveCount(66, { timeout: 15_000 });
  await page.locator(PAGE_BLOCKS).last().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expectCaretInBlock(page);
  await page.evaluate((text) => navigator.clipboard.writeText(text), MARKDOWN);
  await page.keyboard.press("Control+v");
  await page.waitForFunction((blocks) => document.querySelectorAll(blocks).length > 90, PAGE_BLOCKS);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const times = await typeTimed(page, "abc def");
  const sorted = [...times].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? Number.POSITIVE_INFINITY;
  console.log(`TYPING AFTER PASTE ${times.map((time) => time.toFixed(0)).join(", ")} ms; median ${median.toFixed(0)}`);
  // The link's text is a level deeper than storedTypes reads; the typed letters follow the pasted text in its last paragraph.
  await expect.poll(async () => (await storedTypes(page, id)).at(-1)?.[1] ?? "", { timeout: 10_000 }).toMatch(/^Paragraph 29 with bold and a .*inside\.abc def$/);
  expect(times[0]).toBeLessThan(100);
  expect(median).toBeLessThan(50);
});

/** Where the caret is: the index of its block among the page's blocks, its offset, its text node's length, and whether it is on screen. */
async function caretPlace(page: Page): Promise<{ block: number; of: number; atEnd: boolean; atStart: boolean; onScreen: boolean; inEditor: boolean }> {
  return page.evaluate((selector) => {
    const selection = window.getSelection();
    const node = selection?.anchorNode ?? null;
    const element = node ? (node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element)) : null;
    const blocks = [...document.querySelectorAll(selector)];
    const block = blocks.findIndex((entry) => element !== null && entry.contains(element));
    const owner = blocks[block];
    let atEnd = false;
    let atStart = false;
    if (owner && node && selection) {
      const before = document.createRange();
      before.selectNodeContents(owner);
      before.setEnd(node, selection.anchorOffset);
      atStart = before.toString().length === 0;
      atEnd = before.toString().length === (owner.textContent ?? "").replace(/\uFEFF/g, "").length;
    }
    const rect = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).getBoundingClientRect() : null;
    const box = rect && rect.height > 0 ? rect : element?.getBoundingClientRect();
    const onScreen = !!box && box.top >= 0 && box.bottom <= window.innerHeight;
    return { block, of: blocks.length, atEnd, atStart, onScreen, inEditor: document.activeElement?.closest('[data-testid="page-editor-surface"]') != null };
  }, PAGE_BLOCKS);
}

test.describe("an edge key at once after clicking a long page in the tree", () => {
  for (const { key, edge } of [{ key: "Control+End", edge: "end" }, { key: "Control+Home", edge: "start" }] as const) {
    test(`${key}: the caret is at the page's ${edge}, on screen, and the letters typed meanwhile are there`, async ({ page }) => {
      test.setTimeout(60_000);
      await openSignedIn(page, "/drive");
      const name = `Tree edge ${token}`;
      const id = await createItem(page, { type: "page", name: `${name}.dpage`, doc: essayDoc(22) });
      await page.goto("/pages");
      // A click on the name's text in the tree, then the key at once.
      await page.getByRole("tree", { name: "Pages" }).getByText(name, { exact: true }).click();
      await page.keyboard.press(key);
      await page.keyboard.type("Xy", { delay: 20 });
      await expect.poll(() => caretPlace(page), { timeout: 10_000 }).toEqual({ block: edge === "end" ? 65 : 0, of: 66, atEnd: edge === "end", atStart: false, onScreen: true, inEditor: true });
      const stored = await expect.poll(async () => (await storedTypes(page, id))[edge === "end" ? 65 : 0]?.[1] ?? "", { timeout: 10_000 });
      if (edge === "end") await stored.toMatch(/Xy$/);
      else await stored.toBe("XySection 0");
    });
  }

  test("Ctrl+End alone: the caret is at the end of the last block and the page is scrolled there", async ({ page }) => {
    test.setTimeout(60_000);
    await openSignedIn(page, "/drive");
    const name = `Tree end only ${token}`;
    await createItem(page, { type: "page", name: `${name}.dpage`, doc: essayDoc(22) });
    await page.goto("/pages");
    await page.getByRole("tree", { name: "Pages" }).getByText(name, { exact: true }).click();
    await page.keyboard.press("Control+End");
    await expect.poll(() => caretPlace(page), { timeout: 10_000 }).toEqual({ block: 65, of: 66, atEnd: true, atStart: false, onScreen: true, inEditor: true });
  });
});

/**
 * Holds back the page's background-priority tasks for 5 s, as a busy page does. What a quick exit keeps must not depend on such a task having run.
 */
async function slowBackgroundTasks(target: Page | BrowserContext): Promise<void> {
  await target.addInitScript(() => {
    type PostTask = (callback: () => unknown, options?: { priority?: string }) => Promise<unknown>;
    const scheduler = (window as unknown as { scheduler?: { postTask: PostTask } }).scheduler;
    if (!scheduler) return;
    const original = scheduler.postTask.bind(scheduler);
    scheduler.postTask = (callback, options) =>
      options?.priority === "background" ? new Promise((resolve) => setTimeout(() => resolve(original(callback, options)), 5000)) : original(callback, options);
  });
}

/** A 39-block page opened with the caret on a new last line, the word typed there and on screen. */
async function typeLastLine(page: Page, name: string, word: string): Promise<string> {
  const id = await createItem(page, { type: "page", name: `${name}.dpage`, doc: essayDoc(13) });
  await page.goto(`/i/${id}`);
  const surface = page.getByTestId("page-editor-surface");
  await expect(page.locator(PAGE_BLOCKS)).toHaveCount(39, { timeout: 15_000 });
  await page.locator(PAGE_BLOCKS).last().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type(word, { delay: 20 });
  await expect(surface.getByText(word)).toBeVisible();
  return id;
}

test.describe("a line typed just before leaving is kept", () => {
  test("loading another address at once", async ({ page }) => {
    test.setTimeout(60_000);
    await slowBackgroundTasks(page);
    await openSignedIn(page, "/drive");
    const id = await typeLastLine(page, `Leave load ${token}`, "Lateline");
    await page.goto("/tasks/today", { waitUntil: "commit" });
    await page.goto(`/i/${id}`);
    await expect(page.getByTestId("page-editor-surface").getByText("Lateline")).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => docOf(page, id), { timeout: 10_000 }).toContain("Lateline");
  });

  test("closing the tab at once", async ({ page, context }) => {
    test.setTimeout(60_000);
    await slowBackgroundTasks(context);
    await openSignedIn(page, "/drive");
    const id = await typeLastLine(page, `Leave close ${token}`, "Closeline");
    await page.close({ runBeforeUnload: true });
    const next = await context.newPage();
    await next.goto(`/i/${id}`);
    await expect(next.getByTestId("page-editor-surface").getByText("Closeline")).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => docOf(next, id), { timeout: 10_000 }).toContain("Closeline");
    await cleanUp(next, token);
  });

  test("opening another page in the app at once", async ({ page }) => {
    test.setTimeout(60_000);
    await slowBackgroundTasks(page);
    await openSignedIn(page, "/drive");
    const otherId = await createItem(page, { type: "page", name: `Leave other ${token}.dpage` });
    const id = await typeLastLine(page, `Leave app ${token}`, "Appline");
    // The app's own navigation (as a link or the tree does), at once.
    await page.evaluate((href) => {
      window.history.pushState({}, "", href);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, `/i/${otherId}`);
    await expect(page).toHaveURL(new RegExp(`/i/${otherId}`));
    await expect.poll(() => docOf(page, id), { timeout: 10_000 }).toContain("Appline");
    await page.goBack();
    await expect(page.getByTestId("page-editor-surface").getByText("Appline")).toBeVisible({ timeout: 10_000 });
  });
});

/** The table's box against its scroll container: how wide it is drawn and whether the container scrolls sideways. */
async function tableFit(page: Page): Promise<{ overflow: number; cutOff: boolean }> {
  return page.evaluate(() => {
    const table = document.querySelector<HTMLElement>('[data-testid="page-editor-surface"] table.yoopta-table');
    const box = table?.closest<HTMLElement>(".yoopta-table-scroll");
    if (!table || !box) return { overflow: -1, cutOff: true };
    return { overflow: box.scrollWidth - box.clientWidth, cutOff: table.getBoundingClientRect().right > box.getBoundingClientRect().right };
  });
}

test("a new /table fits the text column with the side panel open; a table someone widened still scrolls", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSignedIn(page, "/drive");
  const wideCell = (text: string) => ({ id: `c${text}`, type: "table-data-cell", children: [{ text }], props: { width: 400, asHeader: false, backgroundColor: null } });
  const wide = { id: "t", type: "AdvancedTable", meta: { order: 1, depth: 0 }, value: [{ id: "tt", type: "table", props: { nodeType: "block" }, children: [{ id: "r1", type: "table-row", children: [wideCell("a"), wideCell("b"), wideCell("c")] }] }] };
  const wideId = await createItem(page, { type: "page", name: `Wide table ${token}.dpage`, doc: { p: { id: "p", type: "Paragraph", meta: { order: 0, depth: 0 }, value: [{ id: "pe", type: "paragraph", children: [{ text: "Intro." }], props: { nodeType: "block" } }] }, t: wide } });
  const id = await createItem(page, { type: "page", name: `New table ${token}.dpage` });
  await page.goto(`/i/${id}`);
  const panel = page.getByRole("button", { name: /Show side panel/ });
  if (await panel.isVisible()) await panel.click();
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
  await page.keyboard.type("/table", { delay: 30 });
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("page-editor-surface").locator("table.yoopta-table")).toBeVisible();
  await expect.poll(() => tableFit(page)).toEqual({ overflow: 0, cutOff: false });
  await page.goto(`/i/${wideId}`);
  await expect(page.getByTestId("page-editor-surface").locator("table.yoopta-table")).toBeVisible();
  const scrolls = await tableFit(page);
  expect(scrolls.overflow).toBeGreaterThan(0);
});

test.describe("versions", () => {
  const cell = (text: string) => ({ id: `c${text.length}${text.slice(0, 3)}`, type: "table-data-cell", children: [{ text }], props: { width: 265, asHeader: false, backgroundColor: null } });
  const tableDoc = (third: string) => ({
    p: { id: "p", type: "Paragraph", meta: { order: 0, depth: 0 }, value: [{ id: "pe", type: "paragraph", children: [{ text: "First paragraph." }], props: { nodeType: "block" } }] },
    n: { id: "n", type: "NumberedList", meta: { order: 1, depth: 0 }, value: [{ id: "ne", type: "numbered-list", children: [{ text: "one" }], props: { nodeType: "block" } }] },
    t: { id: "t", type: "AdvancedTable", meta: { order: 2, depth: 0 }, value: [{ id: "tt", type: "table", props: { nodeType: "block" }, children: [{ id: "r1", type: "table-row", children: [{ ...cell("Cell one"), id: "c1" }, { ...cell(""), id: "c2" }, { ...cell(third), id: "c3" }] }] }] },
  });

  /** A page with a table, a named version "Draft one" and a later change to its third cell; opened with All versions showing. */
  async function seedVersions(page: Page): Promise<string> {
    await openSignedIn(page, "/drive");
    const id = await createItem(page, { type: "page", name: `Versions ${token}.dpage`, doc: tableDoc("") });
    const { token: auth } = await session(page);
    const headers = { Authorization: auth };
    expect((await page.request.post(`/api/items/${id}/versions`, { headers, data: { label: "Draft one" } })).ok()).toBe(true);
    await page.request.patch(`/api/collections/items/records/${id}`, { headers, data: { doc: tableDoc("Changed later") } });
    await page.goto(`/i/${id}`);
    await expect(page.getByTestId("page-editor-surface")).toContainText("Changed later", { timeout: 15_000 });
    const show = page.getByRole("button", { name: "Show side panel" });
    if (await show.count()) await show.first().click();
    await page.getByRole("button", { name: /^All versions/ }).click();
    return id;
  }

  test("Compare shows a table row as a row with its empty cell, and no line numbers", async ({ page }) => {
    await seedVersions(page);
    await page.getByRole("button", { name: /^Compare the version from/ }).last().click();
    const compare = page.getByTestId("page-compare");
    await expect(compare).toContainText("| Cell one |  | Changed later |", { timeout: 15_000 });
    await expect(compare).toContainText("| Cell one |  |  |");
    expect(await compare.locator(".cm-lineNumbers").count()).toBe(0);
    // The numbered line reads as a list line, not as a stray number.
    await expect(compare).toContainText("1. one");
  });

  test("clicking a version row shows that version over the page as well as its card", async ({ page }) => {
    await seedVersions(page);
    // The current row also names "Draft one" ("+14 chars since “Draft one”"), so the named row is picked by its kind.
    await page.locator('[data-testid="page-version-row"][data-version-kind="named"]').filter({ hasText: "Draft one" }).getByRole("button").first().click();
    await expect(page.getByTestId("version-card")).toBeVisible();
    await expect(page.getByTestId("snapshot-overlay")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("snapshot-view")).not.toContainText("Changed later");
  });

  test("Save version pressed twice without a name saves under the default name and says so", async ({ page }) => {
    const id = await seedVersions(page);
    await page.getByRole("button", { name: "Save version" }).click();
    await expect(page.getByLabel("Version name")).toBeFocused();
    await page.getByRole("button", { name: "Save version" }).click();
    await expect(page.getByText(/^Version saved as “Saved /)).toBeVisible({ timeout: 10_000 });
    const { token: auth } = await session(page);
    const listed = (await (await page.request.get(`/api/items/${id}/versions`, { headers: { Authorization: auth } })).json()) as { versions?: Array<{ label: string }> };
    expect((listed.versions ?? []).some((version) => version.label.startsWith("Saved "))).toBe(true);
  });
});

test("decorations are not text: a numbered line's number and the paste chip's label stay out of the block's text", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Decor ${token}.dpage`, doc: { n: { id: "n", type: "NumberedList", meta: { order: 0, depth: 0 }, value: [{ id: "ne", type: "numbered-list", children: [{ text: "one" }], props: { nodeType: "block" } }] } } });
  await page.goto(`/i/${id}`);
  const line = page.getByTestId("page-editor-surface").locator('[data-element-type="numbered-list"]');
  await expect(line).toBeVisible({ timeout: 15_000 });
  expect((await line.innerText()).trim()).toBe("one");
  // The number is still drawn.
  expect(await line.evaluate((el) => getComputedStyle(el, "::before").content)).toBe('counter(en-n0) "."');
});

test("light theme: the journal streak's written days read at 4.5:1", async ({ page }) => {
  await openSignedIn(page, "/pages");
  const today = page.locator('[data-testid="journal-card"] li').last();
  await expect(today).toBeVisible({ timeout: 15_000 });
  const madeHere = !(await today.getAttribute("aria-label"))?.endsWith(": entry written");
  if (madeHere) {
    // Today's entry, written by the card's own button, turns today's square into a written one.
    await page.getByTestId("journal-card").getByRole("link", { name: /Write today|Open today/ }).click();
    await expect(page).toHaveURL(/\/i\//);
  }
  const entryUrl = page.url();
  await page.goto("/pages");
  const written = page.locator('[data-testid="journal-card"] li[aria-label$=": entry written"] > span:last-child');
  await expect(written.first()).toBeVisible({ timeout: 15_000 });
  const ratio = await written.first().evaluate((square) => {
    const parse = (value: string) => (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
    const lum = (rgb: number[]) => rgb.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * ([0.2126, 0.7152, 0.0722][i] ?? 0), 0);
    const style = getComputedStyle(square);
    const [a, b] = [lum(parse(style.color)), lum(parse(style.backgroundColor))];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  if (madeHere && /\/i\//.test(entryUrl)) {
    const { token: auth } = await session(page);
    await page.request.delete(`/api/items/${entryUrl.split("/i/")[1]?.split(/[?#]/)[0] ?? ""}`, { headers: { Authorization: auth } });
  }
  expect(ratio).toBeGreaterThanOrEqual(4.5);
});
