/**
 * @file pages-enter-focus.spec.ts
 * @description Enter, Backspace, undo and the caret on the desktop, typed fast: the caret moved by keys counts for the Enter that
 * follows (setup/syncSelection.ts), Backspace that joins two lines keeps the next key (createDriftEditor mergeBlock), a line typed
 * after a click below the text takes Enter (trailingBlock.ts), undo puts the caret back at the end of the line, Enter in a toggle's
 * body stays in the body, and a new list item keeps the order of the letters typed into it (focusBlockAtOrder.ts).
 */
import { expect, test, type Page } from "@playwright/test";
import { blockTextOf, cleanUp, createItem, docOf, uniqueToken } from "./page-helpers";
import { openSignedIn } from "./test-config";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

const TYPES: Record<string, [string, string, Record<string, unknown>?]> = {
  P: ["Paragraph", "paragraph"],
  BL: ["BulletedList", "bulleted-list"],
  T: ["Toggle", "toggle"],
};

/** "P|text|depth" for each line, in order. */
function doc(lines: string[]): Record<string, unknown> {
  return Object.fromEntries(lines.map((line, order) => {
    const [short, text = "", depth = "0"] = line.split("|");
    const [type, element, props] = TYPES[short];
    const id = `b${order}`;
    return [id, { id, type, meta: { order, depth: Number(depth) }, value: [{ id: `${id}e`, type: element, children: [{ text }], props: { nodeType: "block", ...props } }] }];
  }));
}

/** Opens a page of these lines and puts the caret at the end of one of them. */
async function open(page: Page, lines: string[], caretIn?: number): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Enter focus ${token}.dpage`, doc: doc(lines) });
  await page.goto(`/i/${id}`);
  const first = page.locator(blockTextOf("b0")).first();
  await first.waitFor({ timeout: 15_000 });
  if (caretIn !== undefined) {
    await page.locator(blockTextOf(`b${caretIn}`)).first().click();
    await page.keyboard.press("End");
  }
  return id;
}

/** The page's lines as stored, "P|text|depth" in order. */
async function stored(page: Page, id: string): Promise<string[]> {
  const blocks = Object.values(JSON.parse(await docOf(page, id)) as Record<string, { type?: string; meta?: { order: number; depth?: number }; value?: Array<{ children?: Array<{ text?: string }> }> }>)
    .filter((block) => block.type)
    .sort((a, b) => (a.meta?.order ?? 0) - (b.meta?.order ?? 0));
  const short = Object.fromEntries(Object.entries(TYPES).map(([key, [type]]) => [type, key]));
  return blocks.map((block) => {
    const text = (block.value ?? []).flatMap((node) => node.children ?? []).map((leaf) => leaf.text ?? "").join("");
    const depth = block.meta?.depth ?? 0;
    return `${short[block.type ?? ""] ?? block.type}|${text}${depth ? `|${depth}` : ""}`;
  });
}

const expectLines = (page: Page, id: string, lines: string[]) => expect.poll(() => stored(page, id), { timeout: 10_000 }).toEqual(lines);

test("Enter right after moving the caret with the keys splits where the caret is now", async ({ page }) => {
  const id = await open(page, ["P|HelloWorld"], 0);
  await page.keyboard.press("Home");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await page.keyboard.type("X");
  await expectLines(page, id, ["P|Hello", "P|XWorld"]);
});

test("a key typed at once after Backspace joins two lines lands where they meet", async ({ page }) => {
  const id = await open(page, ["P|One", "P|Two"], 1);
  await page.keyboard.press("Home");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("X");
  await expectLines(page, id, ["P|OneXTwo"]);
});

test("a line typed after a click below the text takes Enter", async ({ page }) => {
  const id = await open(page, ["P|Alpha"]);
  const box = await page.getByTestId("page-editor-surface").boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport) throw new Error("no editor surface");
  await page.mouse.click(box.x + box.width / 2, Math.min(viewport.height - 30, box.y + box.height + 200));
  await page.keyboard.type("Z");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Y");
  await expectLines(page, id, ["P|Alpha", "P|Z", "P|Y"]);
});

test("undoing an Enter puts the caret back at the end of the line", async ({ page }) => {
  const id = await open(page, ["P|First"], 0);
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-yoopta-block-id]")).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator("[data-yoopta-block-id]")).toHaveCount(1);
  await page.keyboard.type("X");
  await expectLines(page, id, ["P|FirstX"]);
});

test("Enter at the end of a line in a toggle's body makes the next line in the body", async ({ page }) => {
  const id = await open(page, ["T|Head", "P|in|1"], 1);
  await page.keyboard.press("Enter");
  await page.keyboard.type("more");
  await expectLines(page, id, ["T|Head", "P|in|1", "P|more|1"]);
});

test("a new list item keeps the order of the letters typed into it at once", async ({ page }) => {
  const id = await open(page, ["BL|one"], 0);
  await page.keyboard.press("Enter");
  await page.keyboard.type("two", { delay: 40 });
  // The caret must stay at the end: focusing the item again at its start would put the next letters first.
  await page.waitForTimeout(200);
  await page.keyboard.type("!");
  await expectLines(page, id, ["BL|one", "BL|two!"]);
});
