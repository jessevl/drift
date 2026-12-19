/**
 * @file page-editor-open.spec.ts
 * @description Where the caret goes in a page without a click: a new subpage named with Enter shows the hint in its first block, an
 * edge key pressed at once after opening a long page from the Pages tree goes to that edge, the title's Enter takes the body typed
 * at once, and keys typed right after a click on the stage under a short page land in it (held until the caret is in, keyHold).
 */
import { expect, test, type Page } from "@playwright/test";
import { cleanUp, createItem, docOf, essayDoc, expectCaretInBlock, uniqueToken } from "./page-helpers";
import { openSignedIn } from "./test-config";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

const BLOCKS = '[data-testid="page-editor-surface"] [data-yoopta-block]';

const paragraph = (id: string, order: number, text: string) => ({ id, type: "Paragraph", meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: "paragraph", children: [{ text }], props: { nodeType: "block" } }] });

/** The stored blocks in order, as type and text. */
async function storedTypes(page: Page, id: string): Promise<Array<[string, string]>> {
  type Block = { type: string; meta: { order: number }; value: Array<{ children?: Array<{ text?: string }> }> };
  const doc = JSON.parse(await docOf(page, id)) as Record<string, Block> | null;
  return Object.values(doc ?? {})
    .filter((block) => typeof block?.meta?.order === "number")
    .sort((a, b) => a.meta.order - b.meta.order)
    .map((block) => [block.type, block.value.flatMap((node) => node.children ?? []).map((leaf) => leaf.text ?? "").join("")]);
}

/** Where the caret is: its block's index among the page's blocks, whether it is at the block's start or end, on screen, in the editor. */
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
      const text = before.toString().replace(/\uFEFF/g, "");
      atStart = text.length === 0;
      atEnd = text.length === (owner.textContent ?? "").replace(/\uFEFF/g, "").length;
    }
    const rect = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).getBoundingClientRect() : null;
    const box = rect && rect.height > 0 ? rect : element?.getBoundingClientRect();
    const onScreen = !!box && box.top >= 0 && box.bottom <= window.innerHeight;
    return { block, of: blocks.length, atEnd, atStart, onScreen, inEditor: document.activeElement?.closest('[data-testid="page-editor-surface"]') != null };
  }, BLOCKS);
}

test("naming a new subpage with Enter puts the caret in the first block, with the hint showing", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Parent ${token}.dpage`, doc: { a: paragraph("a", 0, "The parent page.") } });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible();
  await page.locator("[data-docked-bar]").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Add subpage" }).click();
  await expect(page).not.toHaveURL(new RegExp(`/i/${id}$`), { timeout: 15_000 });
  await expect(page.getByLabel("Page title")).toBeFocused();
  await expect(page.getByTestId("page-editor-surface")).toHaveAttribute("data-empty-page", "true");
  await page.keyboard.type(`Sub ${token}`, { delay: 20 });
  await page.keyboard.press("Enter");
  await expectCaretInBlock(page);
  await expect(page.getByTestId("page-editor-surface").locator("[data-placeholder]")).toHaveAttribute("data-placeholder", /Type \/ for blocks/);
});

test("the title's Enter and the body typed at once: every key lands in the first block, and Enter there splits it", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Typed ${token}.dpage`, doc: { a: paragraph("a", 0, "") } });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible();
  const title = page.getByRole("textbox", { name: "Page title" });
  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("## Heading then text", { delay: 0 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("second line", { delay: 0 });
  await expect.poll(() => storedTypes(page, id), { timeout: 10_000 }).toEqual([["HeadingTwo", "Heading then text"], ["Paragraph", "second line"]]);
  await expect(title).toHaveValue(`Typed ${token}`);
});

test("a click far under a short page's text, then typing at once: every key lands in a new last line", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Below ${token}.dpage`, doc: { a: paragraph("a", 0, "The only paragraph.") } });
  await page.goto(`/i/${id}`);
  await expect(page.getByText("The only paragraph.")).toBeVisible();
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("no viewport");
  await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.mouse.click(720, viewport.height - 60);
  await page.keyboard.type("Below.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Next.");
  await expect.poll(() => storedTypes(page, id), { timeout: 10_000 }).toEqual([["Paragraph", "The only paragraph."], ["Paragraph", "Below."], ["Paragraph", "Next."]]);
});

test.describe("an edge key at once after clicking a long page in the tree", () => {
  for (const { key, edge } of [{ key: "Control+End", edge: "end" }, { key: "Control+Home", edge: "start" }] as const) {
    test(`${key}: the caret is at the page's ${edge}, on screen, and the letters typed meanwhile are there`, async ({ page }) => {
      test.setTimeout(60_000);
      await openSignedIn(page, "/drive");
      const name = `Tree edge ${token}`;
      const id = await createItem(page, { type: "page", name: `${name}.dpage`, doc: essayDoc(22) });
      await page.goto("/pages");
      await page.getByRole("tree", { name: "Pages" }).getByText(name, { exact: true }).click();
      await page.keyboard.press(key);
      await page.keyboard.type("Xy", { delay: 20 });
      await expect.poll(() => caretPlace(page), { timeout: 10_000 }).toEqual({ block: edge === "end" ? 65 : 0, of: 66, atEnd: edge === "end", atStart: false, onScreen: true, inEditor: true });
      const stored = expect.poll(async () => (await storedTypes(page, id))[edge === "end" ? 65 : 0]?.[1] ?? "", { timeout: 10_000 });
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
