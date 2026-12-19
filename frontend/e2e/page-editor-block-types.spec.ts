/**
 * @file page-editor-block-types.spec.ts
 * @description How the page editor's text blocks behave and look, on real pages: Backspace at the start of a heading, quote, callout
 * or list item joins it to the line above (whatever its depth), a divider made in a toggle's body stays in it, numbered items count
 * 1., a., i. by depth and restart on other blocks, the to-do box (its labels, a click and a phone tap that keeps the keyboard down), a
 * table's older stored colours drawn in the palette's tints, the outline rail taking the page to a heading, and where every block's text
 * is drawn, at desktop and phone widths.
 */
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem, docOf, uniqueToken } from "./page-helpers";

test.setTimeout(90_000);

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

type Block = { id: string; type: string; meta: { order: number; depth: number }; value: Array<{ props?: Record<string, unknown>; children: Array<{ text?: string }> }> };
const ELEMENT: Record<string, string> = {
  Paragraph: "paragraph", HeadingOne: "heading-one", HeadingTwo: "heading-two", HeadingThree: "heading-three", Blockquote: "blockquote", Callout: "callout",
  BulletedList: "bulleted-list", NumberedList: "numbered-list", TodoList: "todo-list", Code: "code", Toggle: "toggle",
};
const text = (id: string, type: string, order: number, words: string, depth = 0, props: Record<string, unknown> = {}) => ({
  id,
  type,
  meta: { order, depth },
  value: [{ id: `${id}-e`, type: ELEMENT[type], children: [{ text: words }], props: { nodeType: "block", ...props } }],
});
const docOfLines = (lines: Array<[type: string, words: string, depth?: number, props?: Record<string, unknown>]>) =>
  Object.fromEntries(lines.map(([type, words, depth = 0, props = {}], order) => [`b${order}`, text(`b${order}`, type, order, words, depth, props)]));

async function makePage(page: Page, doc: Record<string, unknown>): Promise<string> {
  await openSignedIn(page, "/drive");
  return createItem(page, { type: "page", name: `Block types ${token}.dpage`, doc });
}

/** Opens page `id` and waits for its editor. */
async function open(page: Page, id: string): Promise<void> {
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible({ timeout: TIMEOUTS.navigation });
}

async function stored(page: Page, id: string): Promise<Block[]> {
  const doc = JSON.parse(await docOf(page, id)) as Record<string, Block>;
  return Object.values(doc)
    .filter((b) => b && typeof b === "object" && "meta" in b)
    .sort((a, b) => a.meta.order - b.meta.order);
}
const lines = (blocks: Block[]) => blocks.map((b) => [b.type, b.value[0]?.children.map((c) => c.text ?? "").join("") ?? "", b.meta.depth]);

/** Clicks the text of block `id` and puts the caret at its start. */
async function caretAtStart(page: Page, id: string): Promise<void> {
  await page.locator(`[data-yoopta-block-id="${id}"] [data-element-type]`).first().click();
  await page.keyboard.press("Home");
}

test("Backspace at the start of a heading, quote, callout or nested list item joins it to the line above", async ({ page }) => {
  const id = await makePage(page, docOfLines([["Paragraph", "one"], ["HeadingTwo", "two"], ["Blockquote", "three"], ["Callout", "four"], ["BulletedList", "five", 1], ["TodoList", "", 0]]));
  await open(page, id);
  for (const block of ["b5", "b4", "b3", "b2", "b1"]) {
    await caretAtStart(page, block);
    await page.keyboard.press("Backspace");
  }
  await page.keyboard.type("|");
  await expect.poll(async () => lines(await stored(page, id))).toEqual([["Paragraph", "one|twothreefourfive", 0]]);
});

test("a divider made from the slash menu in a toggle's body stays in it, and Shift+Tab takes it out", async ({ page }) => {
  const id = await makePage(page, docOfLines([["Toggle", "Details"], ["Paragraph", "inside", 1]]));
  await open(page, id);
  await page.locator('[data-yoopta-block-id="b1"] [data-element-type]').click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/divider");
  await expect(page.getByRole("option", { name: /Divider/ }).first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await stored(page, id)).map((b) => [b.type, b.meta.depth])).toEqual([["Toggle", 0], ["Paragraph", 1], ["Divider", 1], ["Paragraph", 1]]);
  await page.locator('[data-block-type="Divider"] hr').click();
  await page.keyboard.press("Shift+Tab");
  await expect.poll(async () => (await stored(page, id)).map((b) => b.meta.depth)).toEqual([0, 1, 0, 1]);
});

test("numbered items count 1., a., i. by depth, run on past deeper items and restart after another block", async ({ page }) => {
  const id = await makePage(page, docOfLines([
    ["NumberedList", "one"], ["NumberedList", "two"], ["NumberedList", "two a", 1], ["BulletedList", "dot", 1], ["NumberedList", "two a again", 1], ["NumberedList", "deep", 2],
    ["NumberedList", "three"], ["Paragraph", "break"], ["NumberedList", "one again"], ["NumberedList", "level 3", 3],
  ]));
  await open(page, id);
  await expect(page.locator('[data-element-type="numbered-list"]')).toHaveCount(8);
  // The number is a CSS counter on the line's ::before, which no script can read; the browser's accessibility tree has it as text.
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as { nodes: Array<{ role?: { value?: string }; name?: { value?: string } }> };
  const words = nodes.filter((node) => node.role?.value === "StaticText").map((node) => node.name?.value ?? "");
  // In page order: the numbers drawn (each as its counter and its dot) with the bulleted and plain lines' text between them.
  expect(words.join("")).toContain("1.2.a.dota.i.3.break1.1.");
});

test("the to-do box is a button labelled by what it does, toggled by a click without moving the caret", async ({ page }) => {
  const id = await makePage(page, docOfLines([["Paragraph", "typing here"], ["TodoList", "buy milk"]]));
  await open(page, id);
  await page.locator('[data-yoopta-block-id="b0"] [data-element-type]').click();
  await page.keyboard.press("End");
  await page.getByRole("button", { name: "Mark as checked" }).click();
  await expect(page.locator('[data-element-type="todo-list"]')).toHaveAttribute("data-checked", "true");
  await expect.poll(async () => (await stored(page, id))[1]?.value[0]?.props?.checked).toBe(true);
  // The caret stayed where it was typing.
  await page.keyboard.type("!");
  await expect.poll(async () => lines(await stored(page, id))[0]).toEqual(["Paragraph", "typing here!", 0]);
  await page.getByRole("button", { name: "Mark as unchecked" }).click();
  await expect.poll(async () => (await stored(page, id))[1]?.value[0]?.props?.checked).toBe(false);
});

test("a table's older stored colours (Title Case names, css colours) are drawn as the nearest hue", async ({ page }) => {
  const cell = (id: string, words: string, backgroundColor: string | null) => ({ id, type: "table-data-cell", children: [{ text: words }], props: { width: 200, asHeader: false, backgroundColor } });
  const table = {
    id: "t",
    type: "AdvancedTable",
    meta: { order: 0, depth: 0 },
    value: [{
      id: "te",
      type: "table",
      props: { headerColumn: false, headerRow: false, columnBackgroundColors: { 1: "Green" } },
      children: [
        { id: "r0", type: "table-row", props: { backgroundColor: "Yellow" }, children: [cell("c00", "row tint", null), cell("c01", "row and column", null)] },
        { id: "r1", type: "table-row", props: { backgroundColor: null }, children: [cell("c10", "css red", "#ff0000"), cell("c11", "column only", null)] },
      ],
    }],
  };
  const id = await makePage(page, { t: table });
  const tints = async () => page.getByTestId("page-editor-surface").locator("td, th").evaluateAll((cells) => cells.map((el) => {
    const own = getComputedStyle(el).backgroundColor;
    const row = getComputedStyle(el.parentElement as Element).backgroundColor;
    return `${el.textContent}: ${own} / ${row}`;
  }));
  await open(page, id);
  await expect(page.getByText("column only")).toBeVisible();
  // Tints of the palette, not the stored values.
  expect(await tints()).toEqual([
    "row tint: rgb(255, 255, 255) / rgb(251, 240, 196)",
    "row and column: color(srgb 0.866667 0.941176 0.882353 / 0.55) / rgb(251, 240, 196)",
    "css red: rgb(249, 222, 219) / rgba(0, 0, 0, 0)",
    "column only: color(srgb 0.866667 0.941176 0.882353 / 0.55) / rgba(0, 0, 0, 0)",
  ]);
});

test("the outline rail lists the headings and a click takes the page to one", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 700 });
  const filler = Array.from({ length: 30 }, (_, i) => ["Paragraph", `line ${i}`] as [string, string]);
  const id = await makePage(page, docOfLines([["HeadingOne", "Start"], ...filler, ["HeadingTwo", "Far down"], ["Paragraph", "end"]]));
  await open(page, id);
  const rail = page.getByRole("navigation", { name: "On this page" });
  await expect(rail.getByRole("button", { name: "Far down" })).toBeVisible();
  const far = page.locator('[data-yoopta-block-id="b31"]');
  await expect(far).not.toBeInViewport();
  await rail.getByRole("button", { name: "Far down" }).click();
  await expect(far).toBeInViewport();
});

test("keys pressed in an embedded board are the board's: the page does not select or move its blocks", async ({ page }) => {
  const id = await makePage(page, docOfLines([["Paragraph", "keep me"]]));
  await open(page, id);
  await page.locator('[data-yoopta-block-id="b0"] [data-element-type]').click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await page.getByText("New whiteboard here").click({ force: true });
  const embed = page.getByTestId("whiteboard-embed");
  await expect(embed).toBeVisible({ timeout: TIMEOUTS.navigation });
  const edit = embed.getByTestId("whiteboard-embed-edit");
  await edit.focus();
  await page.keyboard.press("Enter");
  await expect(embed.getByRole("toolbar", { name: "Tools" })).toBeVisible({ timeout: TIMEOUTS.navigation });
  await edit.focus();
  await page.keyboard.press("Tab");
  const inBoard = () => page.evaluate(() => document.activeElement?.closest('[data-testid="whiteboard-embed"]') !== null);
  await expect.poll(inBoard).toBe(true);
  await expect.poll(async () => (await stored(page, id)).map((b) => b.type)).toEqual(["Paragraph", "ItemEmbed"]);
  const before = lines(await stored(page, id));
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+Shift+ArrowUp");
  await expect(page.locator("[data-block-selected]")).toHaveCount(0);
  expect(await inBoard()).toBe(true);
  await page.waitForTimeout(800);
  expect(lines(await stored(page, id))).toEqual(before);
});

/** For every block, where the first letter of its text is drawn, relative to the page's text column. */
async function letterPlaces(page: Page): Promise<Record<string, [number, number]>> {
  return page.getByTestId("page-editor-surface").evaluate((surface) => {
    const base = surface.getBoundingClientRect();
    const out: Record<string, [number, number]> = {};
    for (const block of Array.from(surface.querySelectorAll<HTMLElement>("[data-yoopta-block-id]"))) {
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        if (!node.data.trim() || node.parentElement?.closest('[contenteditable="false"]')) continue;
        const range = document.createRange();
        range.setStart(node, 0);
        range.setEnd(node, 1);
        const rect = range.getClientRects()[0];
        if (rect) out[block.dataset.yooptaBlockId ?? ""] = [Math.round(rect.left - base.left), Math.round(rect.top - base.top)];
        break;
      }
    }
    return out;
  });
}

const LOOK = docOfLines([
  ["Paragraph", "First line"], ["HeadingOne", "Heading one"], ["Paragraph", "Under one"], ["HeadingTwo", "Heading two"], ["Paragraph", "Under two"], ["HeadingThree", "Heading three"],
  ["Paragraph", "Under three"], ["BulletedList", "Bullet"], ["BulletedList", "Nested bullet", 1], ["NumberedList", "Number"], ["NumberedList", "Nested number", 1], ["TodoList", "Open"],
  ["TodoList", "Done", 0, { checked: true }], ["TodoList", "Nested to-do", 1], ["Blockquote", "A quote"], ["Callout", "A callout", 0, { theme: "default" }], ["Code", "const x = 1;", 0, { language: "ts" }],
  ["Paragraph", "After code"], ["Toggle", "A toggle"], ["Paragraph", "Last line"],
]);

/** Where each block's first letter sits (px from the text column's left and the editor's top), as Drift has drawn pages since its first editor. */
const DESKTOP: Record<string, [number, number]> = { b0: [0, 27], b1: [0, 52], b2: [0, 111], b3: [0, 138], b4: [0, 183], b5: [0, 212], b6: [0, 251], b7: [34, 283], b8: [50, 311], b9: [40, 339], b10: [56, 367], b11: [44, 395], b12: [44, 423], b13: [60, 451], b14: [19, 477], b15: [18, 525], b16: [16, 591], b17: [0, 637], b18: [30, 667], b19: [0, 698] };
const PHONE: Record<string, [number, number]> = { b0: [0, 27], b1: [0, 54], b2: [0, 103], b3: [0, 132], b4: [0, 171], b5: [0, 201], b6: [0, 235], b7: [34, 267], b8: [50, 295], b9: [40, 323], b10: [56, 351], b11: [44, 379], b12: [44, 407], b13: [60, 435], b14: [19, 461], b15: [18, 509], b16: [16, 575], b17: [0, 621], b18: [46, 651], b19: [0, 689] };

async function expectLook(page: Page, places: Record<string, [number, number]>): Promise<void> {
  const id = await makePage(page, LOOK);
  await open(page, id);
  await expect(page.locator('[data-yoopta-block-id="b19"]')).toBeVisible();
  const drawn = await letterPlaces(page);
  for (const [block, [left, top]] of Object.entries(places)) {
    // A pixel either way: the browser rounds sub-pixel lines.
    expect.soft(Math.abs((drawn[block]?.[0] ?? -99) - left), `${block} left`).toBeLessThanOrEqual(1);
    expect.soft(Math.abs((drawn[block]?.[1] ?? -99) - top), `${block} top`).toBeLessThanOrEqual(1);
  }
}

test("every block's text sits in its place, at desktop width", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await expectLook(page, DESKTOP);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 1200 }, hasTouch: true, isMobile: true });

  test("every block's text sits in its place", async ({ page }) => {
    await expectLook(page, PHONE);
  });

  test("a tap on the to-do box checks it once and leaves the keyboard down", async ({ page }) => {
    const id = await makePage(page, docOfLines([["Paragraph", "typing here"], ["TodoList", "buy milk"]]));
    await open(page, id);
    await page.locator('[data-yoopta-block-id="b0"] [data-element-type]').tap();
    await page.getByRole("button", { name: "Mark as checked" }).tap();
    await expect.poll(async () => (await stored(page, id))[1]?.value[0]?.props?.checked).toBe(true);
    // No editable holds the focus after the tap, so Android has no field to raise the keyboard for.
    expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.isContentEditable ?? false)).toBe(false);
    await page.getByRole("button", { name: "Mark as unchecked" }).tap();
    await expect.poll(async () => (await stored(page, id))[1]?.value[0]?.props?.checked).toBe(false);
  });
});
