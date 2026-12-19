/**
 * @file pages-block-selection.spec.ts
 * @description End-to-end tests of the page editor: plain text pastes (by a paste event and by Ctrl+V from the real clipboard), one paragraph per line block; on a long page, Shift+click and Ctrl+Shift+End/Home select across blocks and Backspace, Delete, typing, cut and copy act on the whole range with one Undo; a line typed just before a full page load is there when the page opens again; Ctrl+End right after opening a page from the tree goes to the page's end; a paste after Ctrl+End lands after a closing table; the Pages home's labels have no extensions; the @ menu sets its Create rows apart.
 */
import { expect, test, type Page } from "@playwright/test";
import { cleanUp, createItem, docOf, essayDoc, expectCaretInBlock, openPage, uniqueToken, blockTextOf } from "./page-helpers";
import { openSignedIn } from "./test-config";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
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

/** Pastes as a person's clipboard would, into the focused element. */
async function paste(page: Page, data: Record<string, string>): Promise<void> {
  await page.evaluate((payload) => {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(payload)) transfer.setData(type, value);
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, data);
}

test.describe("plain text paste", () => {
  test("a paste event with only text/plain inserts the text in an empty paragraph", async ({ page }) => {
    const id = await openPage(page, `Plain ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await paste(page, { "text/plain": "Hello world" });
    await page.keyboard.type(" and more", { delay: 20 });
    await expect.poll(() => storedTypes(page, id), { timeout: 10_000 }).toEqual([["Paragraph", "Hello world and more"]]);
  });

  test("plain paragraphs paste as one paragraph per line block", async ({ page }) => {
    const id = await openPage(page, `Plain paras ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await paste(page, { "text/plain": "Para A\n\nPara B\nstill B\n\nPara C" });
    await page.keyboard.type(" end", { delay: 20 });
    await expect.poll(() => storedTypes(page, id), { timeout: 10_000 }).toEqual([
      ["Paragraph", "Para A"],
      ["Paragraph", "Para B\nstill B"],
      ["Paragraph", "Para C end"],
    ]);
  });

  test("Ctrl+V with plain text on the real clipboard inserts it, inline in a paragraph with text", async ({ page, context, browserName }) => {
    test.skip(browserName !== "chromium", "clipboard permissions are Chromium's");
    const id = await openPage(page, `Clipboard ${token}`);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("abc ", { delay: 20 });
    await page.evaluate(() => navigator.clipboard.writeText("Hello world"));
    await page.keyboard.press("Control+v");
    await expect.poll(() => storedTypes(page, id), { timeout: 10_000 }).toEqual([["Paragraph", "abc Hello world"]]);
    await page.keyboard.press("Enter");
    await page.evaluate(() => navigator.clipboard.writeText(Array.from({ length: 30 }, (_, i) => `Plain paragraph ${i + 1}.`).join("\n\n")));
    await page.keyboard.press("Control+v");
    await expect.poll(async () => (await storedTypes(page, id)).length, { timeout: 10_000 }).toBe(31);
    const stored = await storedTypes(page, id);
    expect(stored[1]).toEqual(["Paragraph", "Plain paragraph 1."]);
    expect(stored[30]).toEqual(["Paragraph", "Plain paragraph 30."]);
  });
});

/** A block map from [type, element, text] lines, with block ids b0, b1... */
function docOfLines(lines: Array<[string, string, string]>): Record<string, unknown> {
  const doc: Record<string, unknown> = {};
  lines.forEach(([type, element, text], order) => {
    doc[`b${order}`] = { id: `b${order}`, type, meta: { order, depth: 0 }, value: [{ id: `e${order}`, type: element, children: [{ text }], props: { nodeType: "block" } }] };
  });
  return doc;
}

const ESSAY = essayDoc(33); // 99 blocks: b0..b98
const essayText = (id: string): string => ESSAY[id]?.value[0]?.children[0]?.text ?? "";
const block = (page: Page, id: string) => page.locator(blockTextOf(id)).first();

/** Opens the 99-block essay and waits for its first paragraph. */
async function openEssay(page: Page): Promise<string> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Essay ${token}.dpage`, doc: ESSAY });
  await page.goto(`/i/${id}`);
  await expect(block(page, "b1")).toBeVisible({ timeout: 20_000 });
  return id;
}

/** Clicks just right of the end of a block's last line (the caret goes to the end of the block); with `shift`, as a Shift+click. */
async function clickEnd(page: Page, id: string, shift = false): Promise<void> {
  const target = block(page, id);
  // To the middle: a block that only just fits can have its last line under the status line at the stage's foot.
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = await target.boundingBox();
  if (!box) throw new Error(`no block ${id}`);
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.click(box.x + box.width - 2, box.y + box.height - 8);
  if (shift) await page.keyboard.up("Shift");
}

/** Clicks at the very start of a block's first line; with `shift`, as a Shift+click. */
async function clickStart(page: Page, id: string, shift = false): Promise<void> {
  const target = block(page, id);
  // To the middle: a block that only just fits can have its last line under the status line at the stage's foot.
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = await target.boundingBox();
  if (!box) throw new Error(`no block ${id}`);
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.click(box.x + 1, box.y + 8);
  if (shift) await page.keyboard.up("Shift");
}

const essayUpTo = (last: number): Array<[string, string]> => Array.from({ length: last + 1 }, (_, i): [string, string] => [i % 3 === 0 ? "HeadingTwo" : "Paragraph", essayText(`b${i}`)]);

test.describe("selection across blocks on a long page", () => {
  test("click the end of a paragraph, Shift+click the end of the last block, Backspace: everything after the paragraph goes, and one Undo brings it back", async ({ page }) => {
    test.setTimeout(90_000);
    const id = await openEssay(page);
    await clickEnd(page, "b4");
    await expectCaretInBlock(page);
    await clickEnd(page, "b98", true);
    await page.keyboard.press("Backspace");
    await expect.poll(() => storedTypes(page, id), { timeout: 10_000 }).toEqual(essayUpTo(4));
    await page.keyboard.press("Control+z");
    await expect.poll(async () => (await storedTypes(page, id)).length, { timeout: 10_000 }).toBe(99);
    expect(await storedTypes(page, id)).toEqual(essayUpTo(98));
  });

  test("Ctrl+Shift+End then Delete removes from the caret to the end of the page; Ctrl+Shift+Home then Backspace removes up to it", async ({ page }) => {
    test.setTimeout(90_000);
    const id = await openEssay(page);
    await clickEnd(page, "b10");
    await expectCaretInBlock(page);
    await page.keyboard.press("Control+Shift+End");
    await page.keyboard.press("Delete");
    await expect.poll(() => storedTypes(page, id), { timeout: 10_000 }).toEqual(essayUpTo(10));
    await clickStart(page, "b3");
    await page.keyboard.press("Control+Shift+Home");
    await page.keyboard.press("Backspace");
    await expect.poll(() => storedTypes(page, id), { timeout: 10_000 }).toEqual(essayUpTo(10).slice(3));
  });

  test("typing over a selection from the end of one paragraph to the start of a later one joins them around the typed text", async ({ page }) => {
    test.setTimeout(90_000);
    const id = await openEssay(page);
    await clickEnd(page, "b4");
    await expectCaretInBlock(page);
    await clickStart(page, "b7", true);
    await page.keyboard.type("XY", { delay: 30 });
    const expected = [...essayUpTo(3), ["Paragraph", `${essayText("b4")}XY${essayText("b7")}`] as [string, string], ...essayUpTo(98).slice(8)];
    await expect.poll(() => storedTypes(page, id), { timeout: 10_000 }).toEqual(expected);
  });

  test("Ctrl+C and Ctrl+X take only the selected blocks, and the cut ones paste back", async ({ page, context, browserName }) => {
    test.skip(browserName !== "chromium", "clipboard permissions are Chromium's");
    test.setTimeout(90_000);
    const id = await openEssay(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await clickEnd(page, "b4");
    await expectCaretInBlock(page);
    await clickEnd(page, "b6", true);
    await page.keyboard.press("Control+c");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    // b5 is a paragraph and b6 the heading "Section 2", one block per paragraph of the text; nothing of b4 or b8.
    expect(copied).toBe(`${essayText("b5")}\n\nSection 2`);
    await page.keyboard.press("Control+x");
    await expect.poll(async () => (await storedTypes(page, id)).length, { timeout: 10_000 }).toBe(97);
    await clickEnd(page, "b98");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Control+v");
    await expect.poll(async () => (await storedTypes(page, id)).slice(-2), { timeout: 10_000 }).toEqual([["Paragraph", essayText("b5")], ["HeadingTwo", "Section 2"]]);
  });
});

test("a line typed just before a full page load is there when the page opens again, and is saved", async ({ page }) => {
  test.setTimeout(60_000);
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Leave ${token}.dpage`, doc: docOfLines([["Paragraph", "paragraph", "First paragraph."], ["Paragraph", "paragraph", "Second paragraph."]]) });
  await page.goto(`/i/${id}`);
  await expect(page.getByText("Second paragraph.")).toBeVisible();
  await page.getByText("Second paragraph.").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Quick leave B", { delay: 15 });
  // The line is on screen (a key still in the browser's input queue when the test navigates is dropped by the navigation, not by
  // the app); the save is still waiting, so only the draft carries it across the load.
  await expect(page.getByTestId("page-editor-surface").getByText("Quick leave B")).toBeVisible();
  await page.goto("/pages");
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface").getByText("Quick leave B")).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => docOf(page, id), { timeout: 10_000 }).toContain("Quick leave B");
});

test("Ctrl+End right after opening a page from the tree puts the caret at the page's end; arrows still move in the tree", async ({ page }) => {
  test.setTimeout(60_000);
  await openSignedIn(page, "/drive");
  const name = `Tree end ${token}`;
  const id = await createItem(page, { type: "page", name: `${name}.dpage`, doc: docOfLines([["Paragraph", "paragraph", "First paragraph."], ["Paragraph", "paragraph", "Last paragraph."]]) });
  await createItem(page, { type: "page", name: `${name} sibling.dpage` });
  await page.goto("/pages");
  const tree = page.getByRole("tree", { name: "Pages" });
  const row = tree.getByRole("treeitem", { name: new RegExp(`^${name}$`) });
  await row.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" The end.", { delay: 20 });
  await expect.poll(() => storedTypes(page, id), { timeout: 10_000 }).toEqual([["Paragraph", "First paragraph."], ["Paragraph", "Last paragraph. The end."]]);
  // In the tree the arrow keys still move between pages.
  await row.click();
  await expect(page.locator(":focus")).toBeAttached();
  const before = await page.evaluate(() => document.activeElement?.closest('[role="tree"]') !== null);
  expect(before).toBe(true);
  await page.keyboard.press("ArrowDown");
  expect(await page.evaluate(() => document.activeElement?.closest('[role="tree"]') !== null)).toBe(true);
});

test("Ctrl+End with a table as the last block, then a paste: the pasted text goes after the table", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const table = { id: "t", type: "AdvancedTable", meta: { order: 1, depth: 0 }, value: [{ id: "tt", type: "table", props: { nodeType: "block" }, children: [{ id: "r1", type: "table-row", children: [{ id: "c1", type: "table-data-cell", children: [{ text: "Cell one" }] }, { id: "c2", type: "table-data-cell", children: [{ text: "Cell two" }] }] }] }] };
  const doc = { ...docOfLines([["Paragraph", "paragraph", "Intro paragraph."]]), t: table };
  const id = await createItem(page, { type: "page", name: `Table end ${token}.dpage`, doc });
  await page.goto(`/i/${id}`);
  await expect(page.getByText("Intro paragraph.")).toBeVisible();
  await page.getByText("Intro paragraph.").click();
  await page.keyboard.press("Control+End");
  await paste(page, { "text/plain": "## After the table\n\nPasted line." });
  await expect.poll(async () => (await storedTypes(page, id)).map(([type]) => type), { timeout: 10_000 }).toEqual(["Paragraph", "AdvancedTable", "HeadingTwo", "Paragraph"]);
});

test("the Pages home's action buttons name pages without their extension", async ({ page }) => {
  await openSignedIn(page, "/drive");
  await createItem(page, { type: "page", name: `Labels ${token}.dpage` });
  await page.goto("/pages");
  const button = page.getByRole("button", { name: `Actions for Labels ${token}`, exact: true }).first();
  await expect(button).toBeAttached({ timeout: 10_000 });
  const labels = await page.evaluate(() => [...document.querySelectorAll("[aria-label]")].map((el) => el.getAttribute("aria-label") ?? "").filter((label) => /\.d(page|pages|tasks|board|base|smart|album)\b/.test(label)));
  expect(labels).toEqual([]);
});

test("the @ menu lists pages first and sets the Create rows apart under their own heading", async ({ page }) => {
  await openSignedIn(page, "/drive");
  await createItem(page, { type: "page", name: `Notes-${token}.dpage` });
  const id = await openPage(page, `At ${token}`);
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
  await page.keyboard.type(`@${token}`, { delay: 20 });
  const list = page.getByRole("listbox");
  await expect(list.getByRole("option").first()).toContainText(`Notes-${token}`);
  const create = list.getByRole("group", { name: "Create" });
  await expect(create).toBeVisible();
  await expect(create.getByRole("option").first()).toContainText("Create page");
  expect(await list.locator(':scope > [role="option"]').evaluateAll((rows) => rows.every((row) => !/^Create /.test((row.textContent ?? "").trim())))).toBe(true);
  expect(id).not.toBe("");
});
