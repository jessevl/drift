/**
 * @file pages-long-page.spec.ts
 * @description A long page opens with its first screen of blocks and mounts the rest in steps, and nothing a person does meanwhile loses a block (at 4x CPU slowdown, where the mounting takes long enough to edit in). Enter in the slash menu inserts the highlighted block; a click anywhere under the last block puts the caret in the page; a blank-area click, Ctrl+End and Enter leave no stray empty line; a pasted picture that cannot load shows its placeholder; a wide pasted table shows that it scrolls; creating and naming a page is one Activity entry.
 */
import { expect, test, type Page } from "@playwright/test";
import { blockTextOf, cleanUp, createItem, docOf, essayDoc, expectCaretInBlock, openPage, recordOf, uniqueToken } from "./page-helpers";
import { openSignedIn } from "./test-config";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

type Block = { meta: { order: number }; value: Array<{ children?: Array<{ text?: string }> }> };

/** The stored blocks as [id, text], in order. */
async function storedBlocks(page: Page, id: string): Promise<Array<[string, string]>> {
  const doc = JSON.parse(await docOf(page, id)) as Record<string, Block & { id: string }> | null;
  return Object.values(doc ?? {})
    .filter((block) => typeof block?.meta?.order === "number")
    .sort((a, b) => a.meta.order - b.meta.order)
    .map((block) => [block.id, block.value.flatMap((node) => node.children ?? []).map((leaf) => leaf.text ?? "").join("")]);
}

const textOf = (doc: ReturnType<typeof essayDoc>, id: string): string => doc[id]?.value[0]?.children[0]?.text ?? "";

/** Opens the long page at 4x CPU and waits for its first paragraph in the editor. */
async function openLongPage(page: Page, doc: ReturnType<typeof essayDoc>): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Essay ${token}.dpage`, doc });
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.goto(`/i/${id}`);
  await expect(page.locator(blockTextOf("b1")).first()).toBeVisible({ timeout: 20_000 });
  return id;
}

/**
 * Holds the page's idle callbacks (the long page's mount steps among them) from its load until `__releaseIdle()`: the steps are
 * fast enough to finish before a test's first click, and holding them makes "while the rest is still mounting" certain.
 */
const HOLD_IDLE = `(() => {
  if (!location.pathname.startsWith("/i/")) return;
  const real = window.requestIdleCallback.bind(window);
  const realCancel = window.cancelIdleCallback.bind(window);
  const held = new Map();
  let holding = true;
  let next = 1e6;
  window.requestIdleCallback = (callback, options) => {
    if (!holding) return real(callback, options);
    next += 1;
    held.set(next, callback);
    return next;
  };
  window.cancelIdleCallback = (handle) => {
    if (!held.delete(handle)) realCancel(handle);
  };
  window.__releaseIdle = () => {
    holding = false;
    const callbacks = [...held.values()];
    held.clear();
    for (const callback of callbacks) real(callback);
  };
})()`;

test("editing the first paragraph of a long page right as it opens saves every block", async ({ page }) => {
  test.setTimeout(90_000);
  const doc = essayDoc(62);
  await page.addInitScript(HOLD_IDLE);
  const id = await openLongPage(page, doc);
  const first = page.locator(blockTextOf("b1")).first();
  // The person clicks at the start of the first paragraph and types straight away; the page's idle work has not run yet.
  await first.click({ position: { x: 1, y: 4 } });
  await page.keyboard.type("Edited: ", { delay: 20 });
  // Typed with the idle work held back; now it goes on, the save's own flush with it.
  await page.evaluate(() => (window as unknown as { __releaseIdle: () => void }).__releaseIdle());
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain("Edited: ");
  // Every block made it into the saved document, unchanged but for the edit.
  const expected = Object.keys(doc).map((key): [string, string] => [key, key === "b1" ? `Edited: ${textOf(doc, key)}` : textOf(doc, key)]);
  expect(await storedBlocks(page, id)).toEqual(expected);
  // And the last section is on the page.
  await expect(page.locator(blockTextOf("b185")).first()).toBeVisible();
});

test("Ctrl+End right after a long page opens puts the caret at the end of its real last block", async ({ page }) => {
  test.setTimeout(90_000);
  const doc = essayDoc(62);
  const id = await openLongPage(page, doc);
  await page.locator(blockTextOf("b1")).first().click({ position: { x: 1, y: 4 } });
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" The end.", { delay: 20 });
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain("The end.");
  const stored = await storedBlocks(page, id);
  expect(stored).toHaveLength(186);
  expect(stored[185]).toEqual(["b185", `${textOf(doc, "b185")} The end.`]);
  expect(stored[1]).toEqual(["b1", textOf(doc, "b1")]);
});

/** A block map from [type, element, text] lines, with block ids b0, b1... */
function docOfLines(lines: Array<[string, string, string]>): Record<string, unknown> {
  const doc: Record<string, unknown> = {};
  lines.forEach(([type, element, text], order) => {
    doc[`b${order}`] = { id: `b${order}`, type, meta: { order, depth: 0 }, value: [{ id: `e${order}`, type: element, children: [{ text }], props: { nodeType: "block" } }] };
  });
  return doc;
}

/** The stored blocks as [type, text], in order. */
async function storedTypes(page: Page, id: string): Promise<Array<[string, string]>> {
  const doc = JSON.parse(await docOf(page, id)) as Record<string, Block & { type: string }> | null;
  return Object.values(doc ?? {})
    .filter((block) => typeof block?.meta?.order === "number")
    .sort((a, b) => a.meta.order - b.meta.order)
    .map((block) => [block.type, block.value.flatMap((node) => node.children ?? []).map((leaf) => leaf.text ?? "").join("")]);
}

/** Pastes as a person's clipboard would, into the focused element. */
async function paste(page: Page, data: Record<string, string>): Promise<void> {
  await page.evaluate((payload) => {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(payload)) transfer.setData(type, value);
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, data);
}

test.describe("slash menu", () => {
  for (const delay of [0, 15, 40]) {
    for (const pause of [false, true]) {
      test(`"/tab" typed at ${delay} ms per key${pause ? ", then a pause" : ""}: Enter inserts the highlighted Table`, async ({ page }) => {
        const id = await openPage(page, `Slash ${token}`);
        await page.getByTestId("page-editor-trailing-space").click();
        await expectCaretInBlock(page);
        await page.keyboard.type("/tab", { delay });
        const highlighted = page.locator('[data-testid="slash-option"][aria-selected="true"]');
        await expect(highlighted).toContainText("Table");
        await expect(highlighted).not.toContainText("Contents");
        // The person reads the list before pressing Enter.
        if (pause) await page.waitForTimeout(700);
        await page.keyboard.press("Enter");
        await expect(page.getByTestId("page-editor-surface").locator("table")).toHaveCount(1);
        await expect.poll(async () => (await storedTypes(page, id)).map(([type]) => type), { timeout: 10_000 }).toContain("AdvancedTable");
        expect((await storedTypes(page, id)).map(([type]) => type)).not.toContain("Tabs");
      });
    }
  }
});

test.describe("a click under the last block", () => {
  for (const below of [4, 12, 24, 40]) {
    test(`${below} px under the last paragraph puts the caret in a new last paragraph`, async ({ page }) => {
      await openSignedIn(page, "/drive");
      const id = await createItem(page, { type: "page", name: `Below ${token}.dpage`, doc: docOfLines([["Paragraph", "paragraph", "First paragraph."], ["Paragraph", "paragraph", "Second paragraph."]]) });
      await page.goto(`/i/${id}`);
      await expect(page.getByText("Second paragraph.")).toBeVisible();
      const last = await page.locator('[data-testid="page-editor-surface"] [data-yoopta-block]').last().boundingBox();
      if (!last) throw new Error("no last block");
      await page.mouse.click(last.x + 100, last.y + last.height + below);
      await page.keyboard.type("Below it.", { delay: 20 });
      await expect.poll(() => storedTypes(page, id), { timeout: 10_000 }).toEqual([
        ["Paragraph", "First paragraph."],
        ["Paragraph", "Second paragraph."],
        ["Paragraph", "Below it."],
      ]);
    });
  }

  test("a blank-area click, then Ctrl+End and Enter, leaves no empty line before the new one", async ({ page }) => {
    await openSignedIn(page, "/drive");
    const id = await createItem(page, { type: "page", name: `Stray ${token}.dpage`, doc: docOfLines([["HeadingOne", "heading-one", "Top heading"], ["Paragraph", "paragraph", "First paragraph."], ["Paragraph", "paragraph", "Second paragraph."]]) });
    await page.goto(`/i/${id}`);
    await expect(page.getByText("Second paragraph.")).toBeVisible();
    const last = await page.locator('[data-testid="page-editor-surface"] [data-yoopta-block]').last().boundingBox();
    if (!last) throw new Error("no last block");
    // a click well under the text, Ctrl+End, Enter, a line.
    await page.mouse.click(last.x + 200, last.y + last.height + 300);
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Added line.", { delay: 20 });
    await expect.poll(() => storedTypes(page, id), { timeout: 10_000 }).toEqual([
      ["HeadingOne", "Top heading"],
      ["Paragraph", "First paragraph."],
      ["Paragraph", "Second paragraph."],
      ["Paragraph", "Added line."],
    ]);
    await page.reload();
    await expect(page.getByText("Added line.")).toBeVisible();
    expect(await storedTypes(page, id)).toHaveLength(4);
  });
});

test.describe("a picture that cannot load", () => {
  test.use({ serviceWorkers: "block" });
  for (const [label, data] of [
    ["Markdown", { "text/plain": "![Broken kitchen photo](https://127.0.0.1:1/nope.png)" }],
    ["HTML", { "text/html": '<img src="https://unreachable.invalid/x.jpg" alt="Broken kitchen photo">' }],
  ] as const) {
    test(`pasted as ${label}, it is a picture block with the placeholder, not its alt text`, async ({ page }) => {
      const id = await openPage(page, `Broken ${token}`);
      await page.getByTestId("page-editor-trailing-space").click();
      await expectCaretInBlock(page);
      await paste(page, data);
      const failed = page.getByTestId("image-failed");
      await expect(failed).toBeVisible({ timeout: 10_000 });
      await expect(failed).toContainText("Image could not load");
      await expect.poll(async () => (await storedTypes(page, id)).map(([type]) => type), { timeout: 10_000 }).toContain("Image");
      await expect(page.getByTestId("page-editor-surface").getByText("Broken kitchen photo", { exact: true })).toHaveCount(0);
    });
  }
});

test("a wide table pasted as Markdown with the side panel open shows that it scrolls: a fade and a scroll bar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPage(page, `Wide ${token}`);
  await page.getByRole("button", { name: /Show side panel/ }).first().click();
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
  const cols = 14;
  const header = `| ${Array.from({ length: cols }, (_, i) => `Column header number ${i + 1}`).join(" | ")} |`;
  const rule = `|${" --- |".repeat(cols)}`;
  const row = (r: number) => `| ${Array.from({ length: cols }, (_, j) => `cell ${r}-${j} with some text`).join(" | ")} |`;
  await paste(page, { "text/plain": [header, rule, row(1), row(2), row(3)].join("\n") });
  const scroll = page.locator(".yoopta-table-scroll").first();
  await expect(scroll).toBeVisible();
  const fade = () => scroll.evaluate((el) => { const style = getComputedStyle(el); return style.maskImage || style.getPropertyValue("-webkit-mask-image"); });
  await expect.poll(fade, { timeout: 5_000 }).toContain("linear-gradient");
  expect(await scroll.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  // A scroll bar is drawn under it on every platform (system bars hide on macOS and in headless Chromium): a rail with a thumb as wide as the part in view.
  const rail = page.getByTestId("table-scroll-rail");
  await expect(rail).toBeVisible();
  const bar = () => rail.evaluate((el) => {
    const track = el.getBoundingClientRect();
    const knob = (el.lastElementChild as HTMLElement).getBoundingClientRect();
    return { rail: track.width, thumb: knob.width, left: knob.left - track.left, thumbColor: getComputedStyle(el.lastElementChild as HTMLElement).backgroundColor, railColor: getComputedStyle(el.firstElementChild as HTMLElement).backgroundColor };
  });
  const before = await bar();
  expect(before.thumb).toBeGreaterThan(20);
  expect(before.thumb).toBeLessThan(before.rail / 2);
  expect(before.thumbColor).not.toBe(before.railColor);
  // Dragging the thumb scrolls the table, and the thumb follows.
  const box = await rail.locator("div").last().boundingBox();
  if (!box) throw new Error("no thumb");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 200, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => scroll.evaluate((el) => el.scrollLeft)).toBeGreaterThan(200);
  expect((await bar()).left).toBeGreaterThan(before.left + 150);
});

test("making two subpages and naming them gives one Activity row with their names, not a rename of Untitled", async ({ page }) => {
  test.setTimeout(60_000);
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Ideas ${token}.dpage`, doc: docOfLines([["Paragraph", "paragraph", "The parent page."]]) });
  for (const child of ["A", "B"]) {
    await page.goto(`/i/${id}`);
    await expect(page.getByTestId("page-editor-surface")).toBeVisible();
    await page.locator("[data-docked-bar]").getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Add subpage" }).click();
    await expect(page).not.toHaveURL(new RegExp(`/i/${id}$`), { timeout: 15_000 });
    await expect(page.getByLabel("Page title")).toBeFocused();
    await page.keyboard.type(`Child ${child} ${token}`, { delay: 20 });
    await page.keyboard.press("Enter");
    await expectCaretInBlock(page);
    const childId = new URL(page.url()).pathname.split("/").pop() ?? "";
    await expect.poll(async () => (await recordOf(page, childId, "name")).name, { timeout: 10_000 }).toBe(`Child ${child} ${token}.dpage`);
  }
  await page.goto("/drive/activity");
  const rows = page.getByTestId("activity-row").filter({ hasText: token });
  await expect(rows.filter({ hasText: /added 2 pages/i })).toHaveCount(1, { timeout: 10_000 });
  await expect(rows.filter({ hasText: /renamed/i })).toHaveCount(0);
});
