/**
 * @file ai-compass.spec.ts
 * @description The page's AI panel against a real Compass: a selection across blocks (Ctrl+A, Shift+click) offers the AI button (in the selection toolbar, or floating over Drift's own selection) and Ctrl+J; each rewrite (Fix spelling and grammar, Shorter, Simpler, More formal, More casual) comes back block by block as a diff, "Use this" changes the page as one Undo step and leaves headings, list items and code as they were; Summarize adds a paragraph below; a text changed meanwhile is not overwritten; the phone's format bar has the same menu. Pages are seeded through the API, so nothing races the editor's typing. Needs a running Compass (DRIFT_COMPASS_URL and DRIFT_COMPASS_TOKEN, passed to the backend); the tests skip without one. Compass on a CPU takes a minute or more per rewrite, hence the long waits (repeat runs hit Compass's cache). AI_SHOTS=<dir> saves the menu and the review as screenshots.
 */
import { expect, test, type Page } from "@playwright/test";
import { blockTextOf, cleanUp, createItem, session, uniqueToken } from "./page-helpers";
import { openSignedIn, TIMEOUTS } from "./test-config";

test.skip(!process.env.DRIFT_COMPASS_URL, "needs a running Compass (DRIFT_COMPASS_URL)");
test.setTimeout(600_000);

/** How long a rewrite may take on a CPU. */
const AI_WAIT = 420_000;

type Block = { id: string; type: string; meta: { order: number; depth: number }; value: Array<{ id: string; type: string; children: Array<{ text: string; bold?: boolean }>; props: Record<string, unknown> }> };

const block = (order: number, type: string, element: string, children: Array<{ text: string; bold?: boolean }>): Block => ({
  id: `b${order}`,
  type,
  meta: { order, depth: 0 },
  value: [{ id: `e${order}`, type: element, children, props: { nodeType: "block" } }],
});

/** A heading, two paragraphs (one with a bold word), a code block and a list item. */
const NOTES = [
  block(0, "HeadingTwo", "heading-two", [{ text: "Plans for the kitchen" }]),
  block(1, "Paragraph", "paragraph", [{ text: "We spoke with the builder yesterday and he said that he can probably start on " }, { text: "Monday 12 January", bold: true }, { text: " if we pick the tiles before the end of the month." }]),
  block(2, "Code", "code", [{ text: "budget = 18500" }]),
  block(3, "Paragraph", "paragraph", [{ text: "The budget is 18,500 euros including the new oven, which is a bit more than we wanted but honestly it seems fair." }]),
  block(4, "BulletedList", "bulleted-list", [{ text: "Ask Anna whether she can look after the cat during the works" }]),
];

const TYPOS = [
  block(0, "HeadingTwo", "heading-two", [{ text: "Planing for next week" }]),
  block(1, "Paragraph", "paragraph", [{ text: "Thanks for you're message. I recieved the files yesterday and their all in the shared folder." }]),
  block(2, "BulletedList", "bulleted-list", [{ text: "did you allready send the invoice to accounting?" }]),
];

const docOf = (blocks: Block[]) => Object.fromEntries(blocks.map((b) => [b.id, b]));

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

async function openSeeded(page: Page, blocks: Block[]): Promise<void> {
  await openSignedIn(page, "/drive");
  await expect(page.getByRole("main")).toBeVisible({ timeout: TIMEOUTS.navigation });
  const id = await createItem(page, { type: "page", name: `AI ${token}.dpage`, doc: docOf(blocks) });
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(blockEl(page, blocks[blocks.length - 1]?.id ?? "b0")).toBeVisible({ timeout: TIMEOUTS.navigation });
  // The server lists rewrites once it has read Compass's capabilities (the app asks at start).
  const { token: auth } = await session(page);
  await expect.poll(async () => ((await (await page.request.get("/api/compass", { headers: { Authorization: auth } })).json()) as { features: string[] }).features, { timeout: 60_000 }).toContain("rewrite");
}

const blockEl = (page: Page, id: string) => page.locator(`[data-yoopta-block-id="${id}"]`);
// The block's text element.
const lineOf = (page: Page, id: string) => page.locator(blockTextOf(id)).first();
const textOf = (page: Page, id: string) => lineOf(page, id).innerText();

/** Selects every block of the page with Ctrl+A twice (the first takes the block's text, the second all blocks). */
async function selectAll(page: Page, inside: string): Promise<void> {
  await lineOf(page, inside).click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+a");
  // The AI button shows over the selection in either editor (in the selection toolbar, or floating over the selected blocks).
  await expect(page.getByRole("button", { name: "Rewrite with AI" }).first()).toBeVisible();
}

/** Puts the caret at the start of one block and Shift+clicks the end of another (Drift's own selection across blocks). */
async function shiftClickAcross(page: Page, from: string, to: string): Promise<void> {
  const a = await lineOf(page, from).boundingBox();
  const b = await lineOf(page, to).boundingBox();
  if (!a || !b) throw new Error("blocks not on screen");
  await page.mouse.click(a.x + 2, a.y + a.height / 2);
  await page.keyboard.press("Home");
  await page.keyboard.down("Shift");
  await page.mouse.click(b.x + b.width - 2, b.y + b.height - 4);
  await page.keyboard.up("Shift");
}

const panel = (page: Page) => page.getByTestId("ai-page-panel");
const menu = (page: Page) => page.getByRole("menu", { name: "AI", exact: true });

/** Whether this Compass lists the translate task (the panel shows Translate only then). */
async function translates(page: Page): Promise<boolean> {
  const { token: auth } = await session(page);
  return ((await (await page.request.get("/api/compass", { headers: { Authorization: auth } })).json()) as { features: string[] }).features.includes("translate");
}

async function shoot(page: Page, name: string): Promise<void> {
  if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/${name}.png` });
}

test("Fix spelling and grammar rewrites a selection across blocks, and one Undo takes it back", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await openSeeded(page, TYPOS);
  await selectAll(page, "b1");
  const button = page.getByRole("button", { name: "AI", exact: true });
  await expect(button).toBeVisible();
  await button.click();
  await expect(menu(page)).toBeVisible();
  await expect(menu(page).getByRole("group", { name: "Rewrite 3 blocks" }).getByRole("menuitem")).toHaveText(["Fix spelling and grammar", "Shorter", "Simpler", "More formal", "More casual", ...(await translates(page)) ? ["Translate"] : []]);
  await expect(menu(page).getByRole("group", { name: "Add below" }).getByRole("menuitem")).toHaveText(["Summarize"]);
  await shoot(page, "ai-menu-multi-block");
  await menu(page).getByRole("menuitem", { name: "Fix spelling and grammar" }).click();
  await expect(menu(page)).toBeHidden();
  await expect(panel(page).getByRole("note", { name: /Rewritten by AI/ })).toBeVisible();
  const accept = panel(page).getByRole("button", { name: "Use this" });
  await expect(accept).toBeVisible({ timeout: AI_WAIT });
  await expect(panel(page).getByTestId("ai-rewrite-diff")).toHaveCount(3);
  await expect(panel(page).locator("del").first()).toBeVisible();
  await shoot(page, "ai-review-diff");
  await accept.click();
  await expect(panel(page)).toBeHidden();
  await expect.poll(() => textOf(page, "b1")).toContain("received");
  expect(await textOf(page, "b1")).not.toContain("you're message");
  expect(await textOf(page, "b2")).toMatch(/already/);
  // Each block keeps its kind.
  await expect(blockEl(page, "b0").locator("h2")).toBeVisible();
  await expect(blockEl(page, "b2").locator("li").first()).toBeVisible();
  // One Undo takes every block back.
  await page.keyboard.press("Control+z");
  await expect.poll(() => textOf(page, "b1")).toBe("Thanks for you're message. I recieved the files yesterday and their all in the shared folder.");
  expect(await textOf(page, "b0")).toBe("Planing for next week");
  expect(await textOf(page, "b2")).toBe("did you allready send the invoice to accounting?");
});

for (const [index, mode] of (["Shorter", "Simpler", "More formal", "More casual"] as const).entries()) {
  test(`${mode} from the keyboard (Ctrl+J over Shift+click) keeps every block's kind, skips the code, and keeps the bold`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await openSeeded(page, NOTES);
    await shiftClickAcross(page, "b0", "b4");
    await page.keyboard.press("Control+j");
    await expect(menu(page)).toBeVisible();
    await expect(menu(page).getByRole("menuitem").first()).toBeFocused();
    for (let i = 0; i <= index; i++) await page.keyboard.press("ArrowDown");
    await expect(menu(page).getByRole("menuitem", { name: mode })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(panel(page)).toBeVisible();
    // The result takes the focus when it is ready, so Enter accepts it.
    const accept = panel(page).getByRole("button", { name: "Use this" });
    await expect(accept).toBeFocused({ timeout: AI_WAIT });
    await expect(panel(page).getByText("1 block that is not text stays as it is.")).toBeVisible();
    const before = await Promise.all(["b0", "b1", "b3", "b4"].map((id) => textOf(page, id)));
    const code = await textOf(page, "b2");
    await expect(accept).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(panel(page)).toBeHidden();
    const after = await Promise.all(["b0", "b1", "b3", "b4"].map((id) => textOf(page, id)));
    expect(after).not.toEqual(before);
    expect(await textOf(page, "b2")).toBe(code);
    expect(code).toContain("budget = 18500");
    await expect(blockEl(page, "b0").locator("h2")).toBeVisible();
    // A kept "Monday 12 January" keeps its bold.
    if (after[1]?.includes("12 January")) await expect(blockEl(page, "b1").locator("strong, b, [style*='bold']").first()).toBeVisible();
    await page.keyboard.press("Control+z");
    await expect.poll(() => Promise.all(["b0", "b1", "b3", "b4"].map((id) => textOf(page, id)))).toEqual(before);
  });
}

test("Summarize, from the AI button over a Shift+click selection, adds a paragraph below and leaves the text alone", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await openSeeded(page, NOTES);
  await shiftClickAcross(page, "b1", "b4");
  await page.getByRole("button", { name: "AI", exact: true }).click();
  await menu(page).getByRole("menuitem", { name: "Summarize" }).click();
  await expect(panel(page).getByRole("note", { name: /Summary by AI/ })).toBeVisible();
  const add = panel(page).getByRole("button", { name: "Add below" });
  await expect(add).toBeVisible({ timeout: AI_WAIT });
  const summary = (await panel(page).getByTestId("ai-rewrite-summary").innerText()).trim();
  expect(summary.length).toBeGreaterThan(20);
  await add.click();
  await expect(page.locator("[data-yoopta-block-id]")).toHaveCount(6);
  const last = page.locator("[data-yoopta-block-id]").last();
  await expect(last).toContainText(summary.slice(0, 20));
  expect(await textOf(page, "b3")).toContain("18,500 euros");
  await page.keyboard.press("Control+z");
  await expect(page.locator("[data-yoopta-block-id]")).toHaveCount(5);
});

test("a text changed while the AI writes is not overwritten", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await openSeeded(page, TYPOS);
  await selectAll(page, "b1");
  await page.getByRole("button", { name: "AI", exact: true }).click();
  await menu(page).getByRole("menuitem", { name: "Fix spelling and grammar" }).click();
  const accept = panel(page).getByRole("button", { name: "Use this" });
  await expect(accept).toBeVisible({ timeout: AI_WAIT });
  await lineOf(page, "b2").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Thanks");
  await expect.poll(() => textOf(page, "b2")).toContain("accounting? Thanks");
  await accept.click();
  await expect(page.getByText("The text changed since: choose it again to rewrite it")).toBeVisible();
  expect(await textOf(page, "b1")).toContain("you're message");
});

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  });

  test("the format bar's Aa panel opens the AI menu for the block at the caret, and Undo takes it back", async ({ page }) => {
    await openSeeded(page, TYPOS);
    await lineOf(page, "b1").tap();
    const bar = page.getByRole("toolbar", { name: "Text formatting" });
    await expect(bar).toBeVisible();
    await bar.getByRole("button", { name: "Text styles" }).tap();
    const button = page.getByRole("button", { name: "AI", exact: true });
    const box = await button.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await button.tap();
    await expect(menu(page)).toBeVisible();
    await shoot(page, "ai-menu-phone");
    await menu(page).getByRole("menuitem", { name: "Fix spelling and grammar" }).tap();
    const accept = panel(page).getByRole("button", { name: "Use this" });
    await expect(accept).toBeVisible({ timeout: AI_WAIT });
    await expect(panel(page).getByTestId("ai-rewrite-diff")).toHaveCount(1);
    await accept.tap();
    await expect.poll(() => textOf(page, "b1")).toContain("received");
    await expect(bar).toBeVisible();
    await bar.getByRole("button", { name: "Undo" }).tap();
    await expect.poll(() => textOf(page, "b1")).toContain("recieved");
  });
});
