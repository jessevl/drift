/**
 * @file pages-slash-typing.spec.ts
 * @description Keys typed straight after a block is picked land in that block, in order, whatever the kind and however fast the typing: the slash menu on a desktop for every block kind (at 0, 15 and 40 ms per key), and the phone toolbar's block buttons on a touch phone. The editor's typing gate holds the keys while the new block mounts.
 */
import { expect, test, type Page } from "@playwright/test";
import { cleanUp, docOf, expectCaretInBlock, openPage, uniqueToken } from "./page-helpers";

type Block = { type: string; meta: { order: number }; value: Array<{ children?: Array<{ text?: string }> }> };

/** The page's blocks in order: type and the whole text. */
async function blocks(page: Page, id: string): Promise<Array<[string, string]>> {
  const doc = await docOf(page, id);
  const all = (doc ? (JSON.parse(doc) as Record<string, Block> | null) : null) ?? {};
  return Object.values(all)
    .sort((a, b) => a.meta.order - b.meta.order)
    .map((block) => [block.type, block.value.flatMap((node) => node.children ?? []).map((leaf) => leaf.text ?? "").join("")]);
}

async function startBlock(page: Page, name: string): Promise<string> {
  const id = await openPage(page, name);
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
  await expect(page.getByText("Synced")).toBeVisible();
  return id;
}

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

const TEXT = "echo   hi";
const KINDS: Array<{ query: string; option: RegExp; type: string }> = [
  { query: "text", option: /^Text/, type: "Paragraph" },
  { query: "h1", option: /^Heading 1/, type: "HeadingOne" },
  { query: "h2", option: /^Heading 2/, type: "HeadingTwo" },
  { query: "h3", option: /^Heading 3/, type: "HeadingThree" },
  { query: "bulleted", option: /^Bulleted list/, type: "BulletedList" },
  { query: "numbered", option: /^Numbered list/, type: "NumberedList" },
  { query: "to-do", option: /^To-do list/, type: "TodoList" },
  { query: "quote", option: /^Quote/, type: "Blockquote" },
  { query: "callout", option: /^Callout/, type: "Callout" },
  { query: "code", option: /^Code/, type: "Code" },
  { query: "toggle", option: /^Toggle/, type: "Toggle" },
];

test.describe("typing right after a slash-menu pick", () => {
  for (const delay of [0, 15, 40]) {
    for (const kind of KINDS) {
      test(`${kind.type} at ${delay} ms per key`, async ({ page }) => {
        const id = await startBlock(page, `Slash ${kind.type} ${delay} ${token}`);
        await page.keyboard.type(`/${kind.query}`);
        await page.getByRole("option", { name: kind.option }).first().click();
        await page.keyboard.type(TEXT, { delay });
        await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([[kind.type, TEXT]]);
      });
    }

    test(`Table first cell at ${delay} ms per key`, async ({ page }) => {
      await startBlock(page, `Slash Table ${delay} ${token}`);
      await page.keyboard.type("/table");
      await page.getByRole("option", { name: /^Table/ }).first().click();
      await page.keyboard.type(TEXT, { delay });
      await expect(page.locator("[data-element-type=table], [data-element-type=advanced-table], table").first()).toBeVisible();
      await expect.poll(async () => (await page.locator("table").first().locator("td, th").first().innerText()).trim(), { timeout: 15_000 }).toBe(TEXT);
    });

    test(`Divider then the next paragraph at ${delay} ms per key`, async ({ page }) => {
      const id = await startBlock(page, `Slash Divider ${delay} ${token}`);
      await page.keyboard.type("/divider");
      await page.getByRole("option", { name: /^Divider/ }).first().click();
      await page.keyboard.type(TEXT, { delay });
      await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([["Divider", ""], ["Paragraph", TEXT]]);
    });
  }
});

test.describe("typing right after a phone toolbar block button", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const bar = (page: Page) => page.getByRole("toolbar", { name: "Text formatting" });

  for (const delay of [0, 15, 40]) {
    test(`Heading at ${delay} ms per key`, async ({ page }) => {
      const id = await openPage(page, `Phone H2 ${delay} ${token}`);
      await page.getByTestId("page-editor-trailing-space").tap();
      await expect(bar(page)).toBeVisible();
      await bar(page).getByRole("button", { name: "Text styles" }).tap();
      await page.getByRole("group", { name: "Text styles" }).getByRole("button", { name: "Heading" }).first().tap();
      await page.keyboard.type(TEXT, { delay });
      await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([["HeadingTwo", TEXT]]);
    });

    test(`To-do at ${delay} ms per key`, async ({ page }) => {
      const id = await openPage(page, `Phone todo ${delay} ${token}`);
      await page.getByTestId("page-editor-trailing-space").tap();
      await expect(bar(page)).toBeVisible();
      await bar(page).getByRole("button", { name: "To-do list" }).tap();
      await page.keyboard.type(TEXT, { delay });
      await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([["TodoList", TEXT]]);
    });

    test(`Paragraph (add a block) at ${delay} ms per key`, async ({ page }) => {
      const id = await openPage(page, `Phone para ${delay} ${token}`);
      await page.getByTestId("page-editor-trailing-space").tap();
      await expect(bar(page)).toBeVisible();
      await page.keyboard.type("First");
      await bar(page).getByRole("button", { name: "Add a block" }).tap();
      await page.getByRole("option", { name: /^Text/ }).first().tap();
      await page.keyboard.type(TEXT, { delay });
      await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([["Paragraph", "First"], ["Paragraph", TEXT]]);
    });
  }
});
