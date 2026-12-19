/**
 * @file page-editor-ai.spec.ts
 * @description The page's AI menu on the page editor, with Compass answered by the test
 * (its features and a streamed rewrite), so it runs without a model: the format bar's AI button over a selection and
 * Ctrl+J open the menu with its six modes in order; its keys (arrows wrap, Home, End, Escape closes and gives the page the focus
 * back); a rewrite across blocks comes back as a word diff per block, "Use this" puts it in keeping each block's kind and the bold of
 * kept words, and one Undo takes it all back; Summarize adds a paragraph below that one Undo removes; a text changed while the AI
 * wrote is not overwritten. The assertions are ai-compass.spec's, which needs a real Compass.
 */
import { expect, test, type Page, type Route } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem, expectCaretInBlock, uniqueToken } from "./page-helpers";

test.setTimeout(90_000);
test.use({ viewport: { width: 1280, height: 860 } });

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

type Child = { text: string; bold?: boolean };
const block = (order: number, type: string, element: string, children: Child[]) => ({
  id: `b${order}`,
  type,
  meta: { order, depth: 0 },
  value: [{ id: `e${order}`, type: element, children, props: { nodeType: "block" } }],
});

const TYPOS = [
  block(0, "HeadingTwo", "heading-two", [{ text: "Planing for next week" }]),
  block(1, "Paragraph", "paragraph", [{ text: "Thanks for you're message. I " }, { text: "recieved" }, { text: " the files " }, { text: "yesterday", bold: true }, { text: " and their all in the shared folder." }]),
  block(2, "Code", "code", [{ text: "budget = 18500" }]),
  block(3, "BulletedList", "bulleted-list", [{ text: "did you allready send the invoice to accounting?" }]),
];

const FIXES: Array<[RegExp, string]> = [
  [/Planing/g, "Planning"],
  [/you're message/g, "your message"],
  [/recieved/g, "received"],
  [/their all/g, "they're all"],
  [/allready/g, "already"],
];
const SUMMARY = "The files arrived yesterday and the invoice still has to go to accounting.";

/** Compass as the server relays it: rewrites on, and a rewrite streamed as two deltas and a done event. */
async function fakeCompass(page: Page): Promise<void> {
  await page.route(/\/api\/compass(\?.*)?$/, (route: Route) => route.fulfill({ json: { features: ["rewrite"] } }));
  await page.route(/\/api\/compass\/rewrite/, async (route: Route) => {
    const { mode, blocks } = route.request().postDataJSON() as { mode: string; blocks: string[] };
    const out = mode === "summarize" ? [SUMMARY] : blocks.map((text) => FIXES.reduce((acc, [from, to]) => acc.replace(from, to), text));
    const whole = out.join("\n\n");
    const half = Math.floor(whole.length / 2);
    const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: event("delta", { text: whole.slice(0, half) }) + event("delta", { text: whole.slice(half) }) + event("done", { blocks: out, model: "test" }),
    });
  });
}

async function openSeeded(page: Page): Promise<void> {
  await fakeCompass(page);
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `AI next ${token}.dpage`, doc: Object.fromEntries(TYPOS.map((b) => [b.id, b])) });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(blockEl(page, "b3")).toBeVisible();
}

const blockEl = (page: Page, id: string) => page.locator(`[data-yoopta-block-id="${id}"]`);
const textOf = async (page: Page, id: string) => (await blockEl(page, id).innerText()).replace(/\uFEFF/g, "").trim();
const panel = (page: Page) => page.getByTestId("ai-page-panel");
const menu = (page: Page) => page.getByRole("menu", { name: "AI", exact: true });
const MODES = ["Fix spelling and grammar", "Shorter", "Simpler", "More formal", "More casual", "Summarize"];

/** A selection from the start of block `from` to the end of block `to`, as Shift+click makes it. */
async function selectAcross(page: Page, from: string, to: string): Promise<void> {
  await blockEl(page, from).click();
  await expectCaretInBlock(page);
  await page.keyboard.press("Home");
  const box = await blockEl(page, to).boundingBox();
  if (!box) throw new Error("block not on screen");
  await page.keyboard.down("Shift");
  await page.mouse.click(box.x + box.width - 4, box.y + box.height - 6);
  await page.keyboard.up("Shift");
}

test("the format bar's AI button opens the menu with its modes in order, and its keys move, wrap and close", async ({ page }) => {
  await openSeeded(page);
  await blockEl(page, "b1").click();
  await expectCaretInBlock(page);
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  const button = page.getByRole("toolbar", { name: "Format text" }).getByRole("button", { name: "AI", exact: true });
  await expect(button).toBeVisible();
  await button.click();
  await expect(menu(page)).toBeVisible();
  await expect(menu(page).getByRole("menuitem")).toHaveText(MODES);
  await expect(page.getByTestId("ai-rewrite-menu")).toBeVisible();
  const item = (name: string) => menu(page).getByRole("menuitem", { name });
  await expect(item(MODES[0] ?? "")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(item("Summarize")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item(MODES[0] ?? "")).toBeFocused();
  await page.keyboard.press("End");
  await expect(item("Summarize")).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await expect(item("Shorter")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  await expect(page.getByTestId("page-editor")).toBeFocused();
});

test("Fix spelling and grammar across blocks: a diff per text block, Use this keeps kinds and bold, one Undo takes it back", async ({ page }) => {
  await openSeeded(page);
  await selectAcross(page, "b0", "b3");
  await page.keyboard.press("Control+j");
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(panel(page).getByRole("note", { name: /Rewritten by AI/ })).toBeVisible();
  const accept = panel(page).getByRole("button", { name: "Use this" });
  await expect(accept).toBeFocused();
  await expect(panel(page).getByTestId("ai-rewrite-diff")).toHaveCount(3);
  await expect(panel(page).getByText("1 block that is not text stays as it is.")).toBeVisible();
  await expect(panel(page).locator("del").first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeHidden();
  await expect.poll(() => textOf(page, "b1")).toBe("Thanks for your message. I received the files yesterday and they're all in the shared folder.");
  expect(await textOf(page, "b0")).toBe("Planning for next week");
  expect(await textOf(page, "b3")).toBe("did you already send the invoice to accounting?");
  expect(await blockEl(page, "b2").locator("pre").innerText()).toBe("budget = 18500");
  await expect(blockEl(page, "b0").locator("h2")).toBeVisible();
  await expect(blockEl(page, "b3").locator(".en-bullet")).toBeVisible();
  await expect(blockEl(page, "b1").locator("strong")).toHaveText("yesterday");
  await expect(page.getByTestId("page-editor")).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect.poll(() => textOf(page, "b1")).toBe("Thanks for you're message. I recieved the files yesterday and their all in the shared folder.");
  expect(await textOf(page, "b0")).toBe("Planing for next week");
  expect(await textOf(page, "b3")).toBe("did you allready send the invoice to accounting?");
});

test("Summarize adds a paragraph below the selection and leaves the text alone; one Undo removes it", async ({ page }) => {
  await openSeeded(page);
  await selectAcross(page, "b1", "b3");
  await page.keyboard.press("Control+j");
  await menu(page).getByRole("menuitem", { name: "Summarize" }).click();
  await expect(panel(page).getByRole("note", { name: /Summary by AI/ })).toBeVisible();
  await expect(panel(page).getByTestId("ai-rewrite-summary")).toHaveText(SUMMARY);
  await panel(page).getByRole("button", { name: "Add below" }).click();
  await expect(page.locator("[data-yoopta-block-id]")).toHaveCount(5);
  await expect(page.locator("[data-yoopta-block-id]").last()).toHaveText(SUMMARY);
  expect(await textOf(page, "b1")).toContain("you're message");
  await expect(page.getByTestId("page-editor")).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(page.locator("[data-yoopta-block-id]")).toHaveCount(4);
});

test("a text changed while the AI wrote is not overwritten", async ({ page }) => {
  await openSeeded(page);
  await selectAcross(page, "b0", "b3");
  await page.keyboard.press("Control+j");
  await menu(page).getByRole("menuitem", { name: "Fix spelling and grammar" }).click();
  const accept = panel(page).getByRole("button", { name: "Use this" });
  await expect(accept).toBeVisible();
  await blockEl(page, "b3").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Thanks");
  await expect.poll(() => textOf(page, "b3")).toContain("accounting? Thanks");
  await accept.click();
  await expect(page.getByText("The text changed since: choose it again to rewrite it")).toBeVisible();
  expect(await textOf(page, "b1")).toContain("you're message");
});
