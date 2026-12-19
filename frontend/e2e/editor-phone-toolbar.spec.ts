/**
 * @file editor-phone-toolbar.spec.ts
 * @description The page toolbar on a touch phone: it comes up whenever the editor gets focus (also the second time, which
 * an editor's own focus event can miss) in place of the tab bar, its add button opens the block menu on a new line, and Done puts
 * it away without adding a line under the page.
 */
import { expect, test } from "@playwright/test";
import { cleanUp, docOf, openPage, uniqueToken } from "./page-helpers";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

type Block = { type: string; meta: { order: number }; value: Array<{ children?: Array<{ text?: string }> }> };

/** The page's blocks in order, as [type, text]. */
function blocksOf(doc: string | undefined): Array<[string, string]> {
  // Nothing is stored until the first save.
  const blocks = doc ? (JSON.parse(doc) as Record<string, Block> | null) : null;
  return Object.values(blocks ?? {})
    .sort((a, b) => a.meta.order - b.meta.order)
    .map((block) => [block.type, block.value.flatMap((node) => node.children ?? []).map((leaf) => leaf.text ?? "").join("")]);
}

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

test("the phone toolbar shows while editing, adds a block from its menu and goes away on Done", async ({ page }) => {
  const id = await openPage(page, `Phone toolbar ${token}`);
  const bar = page.getByRole("toolbar", { name: "Text formatting" });
  const tabs = page.getByTestId("phone-tabs");

  await page.getByTestId("page-editor-trailing-space").tap();
  await expect(bar).toBeVisible();
  await expect(tabs).toHaveCount(0);
  await page.keyboard.type("First line");

  await bar.getByRole("button", { name: "Add a block" }).tap();
  await expect(page.getByText("Bulleted list").first()).toBeVisible();
  await page.keyboard.type("h2");
  await page.waitForTimeout(300); // the menu filters on keyup
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300); // the block turns into a heading and takes the caret
  await page.keyboard.type("A heading");
  await expect(page.getByRole("heading", { name: "A heading" })).toBeVisible();

  await bar.getByRole("button", { name: "Done" }).tap();
  await expect(bar).toHaveCount(0);
  await expect(tabs).toBeVisible();
  // The blocks in their order (the stored object's keys are not ordered).
  await expect.poll(async () => blocksOf(await docOf(page, id)), { timeout: 15_000 }).toEqual([
    ["Paragraph", "First line"],
    ["HeadingTwo", "A heading"],
  ]);
  // Done added no empty line under the page.
  expect((await docOf(page, id)).match(/"type":"Paragraph"/g) ?? []).toHaveLength(1);

  await page.getByText("First line").tap();
  await expect(bar).toBeVisible();
});
