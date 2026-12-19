/**
 * @file editor.spec.ts
 * @description Editor regressions on a page of its own: the numbered-list shortcut converts on space, the to-do shortcut handles the dash checkbox syntax, and the trailing click area makes a block with a working slash menu.
 * Ported from planneer@a73f6b2:frontend/e2e/editor-regressions.spec.ts
 */
import { expect, test } from "@playwright/test";
import { cleanUp, docOf, expectCaretInBlock, openPage, recordOf, uniqueToken } from "./page-helpers";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

test.describe("Editor regressions", () => {
  test("the numbered list shortcut converts on space", async ({ page }) => {
    const id = await openPage(page, `Editor regress ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("1. ");
    await page.waitForTimeout(500); // the shortcut converts the block and moves the caret
    await page.keyboard.type("Numbered item");
    await expect(page.getByText("Numbered item")).toBeVisible();
    await expect
      .poll(() => docOf(page, id), { timeout: 15_000 })
      .toMatch(/NumberedList[\s\S]*Numbered item/);
  });

  test("the to-do shortcut handles the dash checkbox syntax", async ({
    page,
  }) => {
    const id = await openPage(page, `Editor regress ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("- ");
    await page.waitForTimeout(500); // the shortcut converts the block and moves the caret
    await page.keyboard.type("[ ] ");
    await page.waitForTimeout(500); // the shortcut converts the block and moves the caret
    await page.keyboard.type("Todo item");
    await expect(page.getByText("Todo item")).toBeVisible();
    await expect
      .poll(() => docOf(page, id), { timeout: 15_000 })
      .toMatch(/TodoList[\s\S]*Todo item/);
    await expect(
      page
        .getByRole("button", { name: /mark as checked|mark as unchecked/i })
        .last(),
    ).toBeVisible();
  });

  test("the trailing click area makes a block with a working slash menu", async ({
    page,
  }) => {
    await openPage(page, `Editor regress ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("/");
    await expect(page.getByText("Bulleted list")).toBeVisible();
  });

  test("typing # offers tags, and Enter adds one to the page and removes the typed text", async ({
    page,
  }) => {
    const id = await openPage(page, `Editor regress ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await expect(page.getByText("Synced")).toBeVisible();
    await page.keyboard.type(`note #tg${token.slice(-6)}`);
    const picker = page.getByTestId("inline-tag-picker");
    // Nobody has this tag yet: the list offers to create it.
    await expect(picker.getByRole("option", { name: /Create/ })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(picker).toHaveCount(0);
    await expect
      .poll(
        async () => JSON.stringify((await recordOf(page, id, "tags")).tags),
        { timeout: 15_000 },
      )
      .toContain(`tg${token.slice(-6)}`);
    await expect(page.locator("[data-yoopta-block]").first()).toHaveText("note");
  });

  test("fast typing after Enter lands in the new block", async ({ page }) => {
    await openPage(page, `Editor regress ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    // The page has loaded and synced: a document applied while typing would undo the Enter (1 run in 120 without this).
    await expect(page.getByText("Synced")).toBeVisible();
    await page.keyboard.type("a");
    await expect(page.locator("[data-yoopta-block]").first()).toHaveText("a");
    // The keys follow the Enter at once, with no wait for the caret: the editor moves it before the next key event is handled.
    await page.keyboard.press("Enter");
    await page.keyboard.type("bcd");
    const blocks = page.locator("[data-yoopta-block]");
    await expect(blocks).toHaveCount(2);
    await expect(blocks.nth(0)).toHaveText("a");
    await expect(blocks.nth(1)).toHaveText("bcd");
  });
});
