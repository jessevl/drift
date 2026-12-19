/**
 * @file pages-toggle.spec.ts
 * @description The toggle block: "+" and Space makes one, Enter adds a line inside it, the chevron hides and shows what is inside (remembered on the device across a reload), Tab moves a block into it and Shift+Tab out, and the slash menu offers "Toggle".
 */
import { expect, test, type Page } from "@playwright/test";
import { cleanUp, docOf, expectCaretInBlock, openPage, uniqueToken } from "./page-helpers";

type Block = { type: string; meta: { order: number; depth?: number }; value: Array<{ children?: Array<{ text?: string }> }> };

async function blocks(page: Page, id: string): Promise<Array<[string, number, string]>> {
  const doc = await docOf(page, id);
  const all = (doc ? (JSON.parse(doc) as Record<string, Block> | null) : null) ?? {};
  return Object.values(all)
    .sort((a, b) => a.meta.order - b.meta.order)
    .map((block) => [block.type, block.meta.depth ?? 0, (block.value[0]?.children ?? []).map((leaf) => leaf.text ?? "").join("")]);
}

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

test.describe("Toggle block", () => {
  test("+ and Space makes a toggle, Enter adds a line inside, the chevron hides it and a reload keeps it hidden", async ({ page }) => {
    const id = await openPage(page, `Toggle ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await expect(page.getByText("Synced")).toBeVisible();
    await page.keyboard.type("+ ", { delay: 15 });
    await expect(page.locator("[data-element-type=toggle]")).toBeVisible();
    await page.keyboard.type("Spare keys", { delay: 15 });
    await page.keyboard.press("Enter");
    await page.keyboard.type("under the mat", { delay: 15 });
    await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([
      ["Toggle", 0, "Spare keys"],
      ["Paragraph", 1, "under the mat"],
    ]);
    const surface = page.getByTestId("page-editor-surface");
    await expect(surface.getByText("under the mat")).toBeVisible();
    await page.getByRole("button", { name: "Hide what is inside" }).click();
    await expect(surface.getByText("under the mat")).toBeHidden();
    await page.reload();
    await expect(surface.getByText("Spare keys")).toBeVisible();
    await expect(surface.getByText("under the mat")).toBeHidden();
    await page.getByRole("button", { name: "Show what is inside" }).click();
    await expect(surface.getByText("under the mat")).toBeVisible();
  });

  test("Tab moves a block into the toggle above and Shift+Tab out; the slash menu offers Toggle", async ({ page }) => {
    const id = await openPage(page, `Toggle tab ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await expect(page.getByText("Synced")).toBeVisible();
    await page.keyboard.type("/toggle", { delay: 15 });
    await page.getByRole("option", { name: /^Toggle/ }).first().click();
    await expect(page.locator("[data-element-type=toggle]")).toBeVisible();
    await expectCaretInBlock(page);
    await page.keyboard.type("Head", { delay: 15 });
    await page.keyboard.press("Enter");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.type("outside", { delay: 15 });
    await page.keyboard.press("Tab");
    await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([
      ["Toggle", 0, "Head"],
      ["Paragraph", 1, "outside"],
    ]);
    await page.keyboard.press("Shift+Tab");
    await expect.poll(() => blocks(page, id), { timeout: 15_000 }).toEqual([
      ["Toggle", 0, "Head"],
      ["Paragraph", 0, "outside"],
    ]);
  });
});
