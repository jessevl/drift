/**
 * @file pages-mention-typing.spec.ts
 * @description `@` in a sentence links to a page or a task as text, and a key typed right after the pick (no pause) lands after the link.
 */
import { expect, test } from "@playwright/test";
import { cleanUp, createItem, docOf, expectCaretInBlock, openPage, uniqueToken } from "./page-helpers";
import { createList, createTask } from "./tasks-helpers";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

test.describe("@ in a sentence, typing straight after the pick", () => {
  test("a page: the next keys land after the link, none lost", async ({ page }) => {
    const id = await openPage(page, `Inline ${token}`);
    const target = await createItem(page, { type: "page", name: `Quick page ${token}.dpage` });
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("See ", { delay: 20 });
    await page.keyboard.type("@");
    await page.keyboard.type(token, { delay: 5 });
    await expect(page.getByRole("option").filter({ hasText: `Quick page ${token}`, hasNotText: "Create" }).first()).toBeVisible();
    await page.keyboard.press("Enter");
    await page.keyboard.type("XYZ", { delay: 5 }); // no pause after choosing
    await expect
      .poll(() => docOf(page, id), { timeout: 15_000 })
      .toMatch(new RegExp(`See [\\s\\S]*/i/${target}[\\s\\S]*XYZ`));
    expect(await docOf(page, id)).not.toContain("internal-link");
  });

  test("a task: becomes an inline link to the task, not a block, and the next keys land after it", async ({ page }) => {
    const id = await openPage(page, `Inline task ${token}`);
    const list = await createList(page, `${token} list.dtasks`);
    const task = await createTask(page, { list, title: `Call ${token} plumber`, completed: false });
    await page.reload();
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("Remember ", { delay: 20 });
    await page.keyboard.type("@");
    await page.keyboard.type(token, { delay: 5 });
    const option = page.getByRole("option").filter({ hasText: `Call ${token} plumber` }).first();
    await expect(option).toBeVisible({ timeout: 15_000 });
    await option.click();
    await page.keyboard.type("XYZ", { delay: 5 });
    await expect
      .poll(() => docOf(page, id), { timeout: 15_000 })
      .toMatch(new RegExp(`Remember [\\s\\S]*/i/${task}[\\s\\S]*XYZ`));
    expect(await docOf(page, id)).not.toContain("internal-link");
  });
});
