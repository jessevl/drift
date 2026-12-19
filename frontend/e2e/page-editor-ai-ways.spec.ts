/**
 * @file page-editor-ai-ways.spec.ts
 * @description The AI panel's ways in on the page editor, against the fake Compass (ai-fake-compass):
 * the block menu's "AI" row opens the panel beside it (Rewrite this block,
 * Turn into, Add below; over every selected block when its block is one of them); Shorter and Translate ▸ Nederlands preview first and
 * "Use this" is one Undo; Ctrl+J over two blocks turns them into a table in their place, and a changed text is refused; "/" → "Write
 * with AI…" (last, in its own group, on the AI tint) offers "From the page above", whose Key points and Continue writing land on the "/"
 * line; with nothing chosen the openers say "Select text to rewrite with AI"; an action whose task Compass does not list does not show,
 * and without Compass nothing does. On a phone (390 px, touch): Aa → AI opens the tiles, three a row; Aa → Select blocks starts with the
 * caret's block (the keyboard goes down), a tap adds a block, All, Copy and X work, and the AI pill opens the tiles for the chosen
 * blocks; a long press on a divider or a picture starts it, on text it does not, and the picture's Quick Look does not open.
 */
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { ALL_TASKS, connect, fakeCompass, hold } from "./ai-fake-compass";
import { cleanUp, createItem, uniqueToken } from "./page-helpers";
import { openSignedIn, TIMEOUTS } from "./test-config";

test.skip(!!process.env.DRIFT_COMPASS_URL, "the server's Compass is set by DRIFT_COMPASS_URL");
test.describe.configure({ mode: "serial" });
test.setTimeout(90_000);

type Block = { id: string; type: string; meta: { order: number; depth: number }; value: Array<{ id: string; type: string; children: Array<{ text: string }>; props: Record<string, unknown> }> };
const block = (order: number, type: string, element: string, text: string): Block => ({
  id: `b${order}`,
  type,
  meta: { order, depth: 0 },
  value: [{ id: `e${order}`, type: element, children: [{ text }], props: { nodeType: "block" } }],
});
const OVENS = "We compared three ovens. The Bosch costs 899 euros and has steam. The AEG is 749 euros without steam.";
const CAT = "Anna can look after the cat during the works.";
const PAGE = [block(0, "HeadingTwo", "heading-two", "Kitchen renovation"), block(1, "Paragraph", "paragraph", OVENS), block(2, "Paragraph", "paragraph", CAT), block(3, "Paragraph", "paragraph", "")];
const DIVIDER: Block = { id: "d", type: "Divider", meta: { order: 0, depth: 0 }, value: [{ id: "de", type: "divider", children: [{ text: "" }], props: { nodeType: "void", theme: "solid", color: "#EFEFEE" } }] };
const docOf = (blocks: Block[]) => Object.fromEntries(blocks.map((b, order) => [b.id, { ...b, meta: { ...b.meta, order } }]));

let fake: ReturnType<typeof fakeCompass>;
let fakeUrl = "";
let token = "";

test.beforeAll(async () => {
  fake = fakeCompass();
  await new Promise<void>((resolve) => fake.server.listen(0, "127.0.0.1", resolve));
  fakeUrl = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}`;
});
test.afterAll(async () => {
  await new Promise<void>((resolve) => fake.server.close(() => resolve()));
});
test.beforeEach(() => {
  token = uniqueToken();
  fake.tasks.splice(0, fake.tasks.length, ...ALL_TASKS);
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
  await connect(page, "");
});

async function openPage(page: Page, connected = true, blocks: Block[] = PAGE): Promise<void> {
  await openSignedIn(page, "/drive");
  await expect(page.getByRole("main")).toBeVisible({ timeout: TIMEOUTS.navigation });
  if (connected) await connect(page, fakeUrl);
  const id = await createItem(page, { type: "page", name: `AI ways next ${token}.dpage`, doc: docOf(blocks) });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(blockEl(page, "b2")).toBeVisible({ timeout: TIMEOUTS.navigation });
}

const blockEl = (page: Page, id: string) => page.locator(`[data-yoopta-block-id="${id}"]`);
const blocks = (page: Page) => page.locator("[data-yoopta-block-id]");
const textOf = async (page: Page, id: string) => (await blockEl(page, id).innerText()).replace(/\uFEFF/g, "").trim();
const panel = (page: Page) => page.getByTestId("ai-page-panel");
const aiMenu = (page: Page, name = "AI") => page.getByRole("menu", { name, exact: true });
const group = (page: Page, name: string, menu = "AI") => aiMenu(page, menu).getByRole("group", { name, exact: true }).getByRole("menuitem");
const slashOption = (page: Page) => page.getByTestId("slash-option").filter({ hasText: "Write with AI" });
const blockMenu = (page: Page) => page.getByRole("menu", { name: /^(Block actions|Actions for \d+ blocks)$/ });

async function openBlockMenu(page: Page, id: string): Promise<void> {
  await blockEl(page, id).hover();
  const grip = page.getByTestId("block-handles").getByRole("button", { name: "Drag to reorder" });
  await expect(grip).toBeVisible();
  await grip.click();
  await expect(blockMenu(page)).toBeVisible();
}

async function slashOnLastLine(page: Page): Promise<void> {
  await blocks(page).last().click();
  await page.keyboard.type("/");
  await expect(page.getByTestId("slash-option").first()).toBeVisible();
}

test("the block menu's AI row opens the panel beside it; Shorter previews, Use this rewrites, one Undo takes it back", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await openPage(page);
  await openBlockMenu(page, "b1");
  const row = blockMenu(page).getByRole("menuitem", { name: "AI", exact: true });
  await expect(blockMenu(page).getByRole("menuitem").first()).toHaveText("AI");
  const menuBox = await blockMenu(page).boundingBox();
  await row.click();
  await expect(aiMenu(page)).toBeVisible();
  // Beside the block menu, as a submenu.
  const aiBox = await aiMenu(page).boundingBox();
  expect(aiBox?.x ?? 0).toBeGreaterThan((menuBox?.x ?? 0) + (menuBox?.width ?? 0) - 1);
  await expect(group(page, "Rewrite this block")).toHaveText(["Fix spelling and grammar", "Shorter", "Simpler", "More formal", "More casual", "Translate"]);
  await expect(group(page, "Turn into")).toHaveText(["List", "To-dos", "Table"]);
  await expect(group(page, "Add below")).toHaveText(["Summarize"]);
  await expect(group(page, "Rewrite this block").first()).toBeFocused();
  await group(page, "Rewrite this block").filter({ hasText: "Shorter" }).click();
  const accept = panel(page).getByRole("button", { name: "Use this" });
  await expect(accept).toBeVisible();
  await expect(panel(page).getByTestId("ai-rewrite-diff")).toHaveCount(1);
  await accept.click();
  await expect(panel(page)).toBeHidden();
  await expect.poll(() => textOf(page, "b1")).toBe("We compared three ovens.");
  await expect(page.getByTestId("page-editor")).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect.poll(() => textOf(page, "b1")).toBe(OVENS);
});

test("over selected blocks the block menu's AI row takes them all; Add below ▸ Summarize adds a paragraph under them", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await openPage(page);
  // Two blocks selected from the caret (Escape, then Shift+Down), then the grip of one of them.
  await blockEl(page, "b1").click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(page.locator("[data-block-selected]")).toHaveCount(2);
  await openBlockMenu(page, "b2");
  await blockMenu(page).getByRole("menuitem", { name: "AI", exact: true }).click();
  await expect(group(page, "Rewrite 2 blocks")).toHaveCount(6);
  await group(page, "Add below").filter({ hasText: "Summarize" }).click();
  await panel(page).getByRole("button", { name: "Add below" }).click();
  await expect(panel(page)).toBeHidden();
  await expect(blocks(page)).toHaveCount(5);
  await expect(blocks(page).nth(3)).toHaveText("Ovens compared.");
  expect(await textOf(page, "b1")).toBe(OVENS);
});

test("Translate opens its languages in place; Nederlands shows the translation, Use this puts it in", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await openPage(page);
  await openBlockMenu(page, "b2");
  await blockMenu(page).getByRole("menuitem", { name: "AI", exact: true }).click();
  await group(page, "Rewrite this block").filter({ hasText: "Translate" }).click();
  await expect(group(page, "Translate to")).toHaveText(["Translate to", /English$/, /Nederlands$/, /Deutsch$/, /Français$/, /Español$/]);
  await aiMenu(page).getByRole("menuitem", { name: "Nederlands" }).click();
  await expect(panel(page).getByRole("note", { name: /Translated by AI/ })).toBeVisible();
  await expect(panel(page).getByTestId("ai-rewrite-summary")).toContainText(`NL ${CAT}`);
  await panel(page).getByRole("button", { name: "Use this" }).click();
  await expect.poll(() => textOf(page, "b2")).toBe(`NL ${CAT}`);
  // The caret goes back to the page (slate-react focuses it a moment after the change), so Undo reaches it.
  await expect(page.getByTestId("page-editor")).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect.poll(() => textOf(page, "b2")).toBe(CAT);
});

test("Ctrl+J over two blocks turns them into a table in their place, one Undo brings them back; a changed text is refused", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await openPage(page);
  const select = async () => {
    await blockEl(page, "b1").click();
    await page.keyboard.press("Home");
    const b = await blockEl(page, "b2").boundingBox();
    if (!b) throw new Error("blocks not on screen");
    await page.keyboard.down("Shift");
    await page.mouse.click(b.x + b.width - 2, b.y + b.height - 4);
    await page.keyboard.up("Shift");
    await page.keyboard.press("Control+j");
  };
  await select();
  await expect(group(page, "Rewrite 2 blocks")).toHaveCount(6);
  await group(page, "Turn into").filter({ hasText: "Table" }).click();
  const table = panel(page).getByTestId("ai-result-table");
  await expect(table.locator("th")).toHaveText(["Oven", "Price"]);
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await panel(page).getByRole("button", { name: "Replace" }).click();
  await expect(panel(page)).toBeHidden();
  await expect(page.locator("[data-yoopta-block-id] table")).toBeVisible();
  await expect(page.locator("[data-yoopta-block-id] table")).toContainText("749 euros");
  await expect(blockEl(page, "b1")).toHaveCount(0);
  await expect(page.getByTestId("page-editor")).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect.poll(() => textOf(page, "b1")).toBe(OVENS);
  await expect(page.locator("[data-yoopta-block-id] table")).toHaveCount(0);
  expect(await textOf(page, "b2")).toBe(CAT);

  // The text changes after the answer: Replace leaves the page alone.
  await select();
  await group(page, "Turn into").filter({ hasText: "Table" }).click();
  const replace = panel(page).getByRole("button", { name: "Replace" });
  await expect(replace).toBeVisible();
  await blockEl(page, "b2").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Thanks");
  await replace.click();
  await expect(page.getByText(/The text changed since/)).toBeVisible();
  await expect(page.locator("[data-yoopta-block-id] table")).toHaveCount(0);
  expect(await textOf(page, "b1")).toBe(OVENS);
});

test('"/" → Write with AI (last, its own group, AI tint) offers the page above; Key points and Continue writing land on the line', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await openPage(page);
  await slashOnLastLine(page);
  await expect(slashOption(page)).toHaveCount(1);
  await expect(page.getByTestId("slash-option").last()).toContainText("Write with AI");
  await page.keyboard.type("wri");
  await expect(page.getByTestId("slash-option").first()).toContainText("Write with AI");
  await page.keyboard.press("Enter");
  await expect(group(page, "From the page above", "Write with AI")).toHaveText(["Continue writing", "Summarize the page above", "Key points"]);
  await expect.poll(() => textOf(page, "b3")).toBe("");
  await group(page, "From the page above", "Write with AI").filter({ hasText: "Key points" }).click();
  const list = panel(page).getByTestId("ai-result-list");
  await expect(list.locator("li")).toHaveText(["The Bosch has steam.", "The AEG is cheapest."]);
  await panel(page).getByRole("button", { name: "Add here" }).click();
  await expect(panel(page)).toBeHidden();
  await expect(blocks(page)).toHaveCount(6);
  await expect(blocks(page).nth(3)).toContainText("Three ovens were compared.");
  await expect(blocks(page).nth(4)).toContainText("The Bosch has steam.");
  await expect(blocks(page).nth(5)).toContainText("The AEG is cheapest.");
  await expect(blockEl(page, "b3")).toHaveCount(0);
  await expect(page.getByTestId("page-editor")).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(blocks(page)).toHaveCount(4);

  // A new empty line under the cat, then Continue writing.
  await blockEl(page, "b2").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(blocks(page)).toHaveCount(5);
  await page.keyboard.type("/");
  await slashOption(page).click();
  await group(page, "From the page above", "Write with AI").filter({ hasText: "Continue writing" }).click();
  await panel(page).getByRole("button", { name: "Add here" }).click();
  await expect(panel(page)).toBeHidden();
  await expect(blocks(page)).toHaveCount(5);
  await expect(blocks(page).nth(3)).toHaveText("Next we choose the tiles.");
});

test("with nothing chosen, Ctrl+J says so; an action whose task Compass does not list does not show, and without Compass there is no AI", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  fake.tasks.splice(0, fake.tasks.length, "rewrite");
  await openPage(page);
  await blockEl(page, "b3").click();
  await page.keyboard.press("Control+j");
  await expect(page.getByText("Select text to rewrite with AI")).toBeVisible();
  await expect(aiMenu(page)).toHaveCount(0);
  await openBlockMenu(page, "b1");
  await blockMenu(page).getByRole("menuitem", { name: "AI", exact: true }).click();
  await expect(group(page, "Rewrite this block")).toHaveText(["Fix spelling and grammar", "Shorter", "Simpler", "More formal", "More casual"]);
  await expect(aiMenu(page).getByRole("group", { name: "Turn into" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await slashOnLastLine(page);
  await slashOption(page).click();
  await expect(group(page, "From the page above", "Write with AI")).toHaveText(["Summarize the page above"]);
  await page.keyboard.press("Escape");

  await connect(page, "");
  await page.reload();
  await expect(blockEl(page, "b2")).toBeVisible({ timeout: TIMEOUTS.navigation });
  await openBlockMenu(page, "b1");
  await expect(blockMenu(page).getByRole("menuitem", { name: "AI", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await slashOnLastLine(page);
  await expect(slashOption(page)).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  });

  const tapText = (page: Page, id: string) => blockEl(page, id).locator("[data-slate-string]").first().tap();

  test("Aa → AI opens the panel as tiles, three a row; To-dos replaces the block; on an empty line it says to choose text", async ({ page }) => {
    await openPage(page);
    await tapText(page, "b1");
    const bar = page.getByRole("toolbar", { name: "Text formatting" });
    await expect(bar).toBeVisible();
    await bar.getByRole("button", { name: "Text styles" }).tap();
    await page.getByRole("button", { name: "AI", exact: true }).tap();
    const tiles = group(page, "Rewrite this block");
    await expect(tiles).toHaveText(["Fix", "Shorter", "Simpler", "Formal", "Casual", "Translate"]);
    const boxes = await Promise.all([0, 1, 2, 3].map((i) => tiles.nth(i).boundingBox()));
    expect(boxes[0]?.y).toBe(boxes[2]?.y);
    expect(boxes[3]?.y ?? 0).toBeGreaterThan(boxes[0]?.y ?? 0);
    expect(boxes[0]?.height ?? 0).toBeGreaterThanOrEqual(44);
    await group(page, "Turn into").filter({ hasText: "To-dos" }).tap();
    await expect(panel(page).getByTestId("ai-result-list")).toContainText("Compare the Bosch");
    await panel(page).getByRole("button", { name: "Replace" }).tap();
    await expect(blocks(page).nth(1)).toContainText("Compare the Bosch");
    await expect(blocks(page).nth(2)).toContainText("Ask Anna about the cat");
    await expect(blockEl(page, "b1")).toHaveCount(0);

    await blockEl(page, "b3").tap();
    await bar.getByRole("button", { name: "Text styles" }).tap();
    await page.getByRole("button", { name: "AI", exact: true }).tap();
    await expect(page.getByText("Select text to rewrite with AI")).toBeVisible();
  });

  test("Aa → Select blocks starts with the caret's block; a tap adds the next; All, Copy, X; the AI pill opens the tiles for both", async ({ page }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await openPage(page);
    await tapText(page, "b1");
    const bar = page.getByRole("toolbar", { name: "Text formatting" });
    await bar.getByRole("button", { name: "Text styles" }).tap();
    await page.getByRole("button", { name: "Select blocks" }).tap();
    const selection = page.getByRole("toolbar", { name: "Block selection" });
    await expect(selection).toContainText("1 selected");
    // The caret and the keyboard are gone; the block is tinted.
    await expect(page.getByTestId("page-editor")).not.toBeFocused();
    await expect(blockEl(page, "b1")).toHaveAttribute("data-block-selected", "true");
    // A tap adds the next block and puts no caret there.
    await tapText(page, "b2");
    await expect(selection).toContainText("2 selected");
    await expect(page.getByTestId("page-editor")).not.toBeFocused();
    await selection.getByRole("button", { name: "Copy selected blocks" }).tap();
    await expect(selection).toContainText("Copied");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toBe(`${OVENS}\n\n${CAT}`);
    await selection.getByRole("button", { name: "Select all blocks" }).tap();
    await expect(selection).toContainText("4 selected");
    await expect(selection.getByRole("button", { name: "Select all blocks" })).toBeDisabled();
    await selection.getByRole("button", { name: "Clear selection" }).tap();
    await expect(selection).toHaveCount(0);
    await expect(page.locator("[data-block-selected]")).toHaveCount(0);

    await tapText(page, "b1");
    await bar.getByRole("button", { name: "Text styles" }).tap();
    await page.getByRole("button", { name: "Select blocks" }).tap();
    await tapText(page, "b2");
    await expect(selection).toContainText("2 selected");
    // The desktop's floating AI button does not show over a phone's selection: the bar has the pill.
    await expect(page.locator("[data-keeps-range] [data-ai-menu-button]")).toHaveCount(0);
    await selection.getByRole("button", { name: "AI for the selected blocks" }).tap();
    await expect(group(page, "Rewrite 2 blocks")).toHaveCount(6);
    await group(page, "Turn into").filter({ hasText: "List" }).tap();
    await expect(panel(page).getByTestId("ai-result-list")).toContainText("Compare the Bosch");
    await panel(page).getByRole("button", { name: "Replace" }).tap();
    await expect(blocks(page)).toHaveCount(4);
    await expect(blocks(page).nth(1)).toContainText("Compare the Bosch");
    await expect(selection).toHaveCount(0);
  });

  test("a long press on a divider or a picture starts Select blocks with that block; on text it does not", async ({ page }) => {
    await openSignedIn(page, "/drive");
    const picture: Block = { id: "p", type: "Image", meta: { order: 0, depth: 0 }, value: [{ id: "pe", type: "image", children: [{ text: "" }], props: { src: new URL("/icons/app-icon-maskable.svg", page.url()).href, alt: "Drift", srcSet: null, bgColor: null, fit: "contain", sizes: { width: 200, height: 200 }, nodeType: "void" } }] };
    await openPage(page, true, [...PAGE.slice(0, 2), DIVIDER, picture, ...PAGE.slice(2)]);
    const selection = page.getByRole("toolbar", { name: "Block selection" });
    // Text: the system's long press (word selection) stays; Drift starts nothing. A long press is a time, so this one waits it out.
    const text = await blockEl(page, "b1").locator("[data-slate-string]").first().boundingBox();
    if (!text) throw new Error("no text");
    await hold(page, text.x + 10, text.y + text.height / 2, async () => {
      await page.evaluate(() => new Promise((done) => setTimeout(done, 800)));
    });
    await expect(selection).toHaveCount(0);
    // The divider: held 8 px above its 1 px line, in the room its block keeps around the line.
    const line = await blockEl(page, "d").locator("hr").boundingBox();
    if (!line) throw new Error("no divider");
    await hold(page, line.x + line.width / 2, line.y - 8, () => expect(selection).toContainText("1 selected"));
    await expect(blockEl(page, "d")).toHaveAttribute("data-block-selected", "true");
    await selection.getByRole("button", { name: "Clear selection" }).tap();
    await expect(selection).toHaveCount(0);
    // A picture: its Quick Look does not open on the lifted finger.
    const img = blockEl(page, "p").locator("img").first();
    await expect(img).toBeVisible();
    const box = await img.boundingBox();
    if (!box) throw new Error("no picture");
    await hold(page, box.x + box.width / 2, box.y + box.height / 2, () => expect(selection).toContainText("1 selected"));
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // A tap adds the paragraph under it; the AI pill takes the text of the one text block (the picture is skipped).
    await tapText(page, "b2");
    await expect(selection).toContainText("2 selected");
    await selection.getByRole("button", { name: "AI for the selected blocks" }).tap();
    await expect(group(page, "Rewrite this block")).toHaveCount(6);
  });
});
