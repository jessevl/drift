/**
 * @file pages-shortcuts-and-titles.spec.ts
 * @description Block shortcuts at any typing speed, inline links, page titles, Open today, the page menu and the find bar.
 */
import { expect, test } from "@playwright/test";
import { openSignedIn } from "./test-config";
import { cleanUp, createItem, docOf, expectCaretInBlock, openPage, uniqueToken } from "./page-helpers";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

test.describe("Block shortcuts at any typing speed", () => {
  const cases: Array<[string, string, string]> = [
    ["# ", "HeadingOne", "Title"],
    ["## ", "HeadingTwo", "Why"],
    ["### ", "HeadingThree", "Deep"],
    ["> ", "Blockquote", "Quoted"],
  ];
  for (const delay of [15, 40, 80]) {
    for (const [keys, type, text] of cases) {
      test(`${JSON.stringify(keys)} converts with ${delay} ms between keys`, async ({ page }) => {
        const id = await openPage(page, `Shortcut ${token}`);
        await page.getByTestId("page-editor-trailing-space").click();
        await expectCaretInBlock(page);
        await page.keyboard.type(keys + text, { delay });
        await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toMatch(new RegExp(`${type}[\\s\\S]*${text}`));
        expect(await docOf(page, id)).not.toContain(`"${keys.trim()} ${text}`);
      });
    }
  }
});

test.describe("@ in a sentence", () => {
  test("inserts an inline link, keeps the text around it and the caret after it", async ({ page }) => {
    const id = await openPage(page, `Inline ${token}`);
    const target = await createItem(page, { type: "page", name: `Slow web ${token}.dpage` });
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("Before text then ", { delay: 20 });
    await page.keyboard.type("@");
    // The picker is driven by the page text: the query is typed after the @ and ends at a space, so the unique token is typed.
    await page.keyboard.type(token, { delay: 5 });
    await expect(page.getByRole("option").filter({ hasText: `Slow web ${token}`, hasNotText: "Create" }).first()).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Link to an item or task" })).toBeHidden();
    await page.waitForTimeout(150); // a person pauses after choosing
    await page.keyboard.type(" and after", { delay: 20 });
    await expect
      .poll(() => docOf(page, id), { timeout: 15_000 })
      .toMatch(new RegExp(`Before text then [\\s\\S]*/i/${target}[\\s\\S]* and after`));
    expect(await docOf(page, id)).not.toContain("internal-link");
  });
});

test.describe("Page titles", () => {
  test("a title another page already has gets a suffix and a note, never a different name", async ({ page }) => {
    await openPage(page, `Other ${token}`);
    await createItem(page, { type: "page", name: `Dup ${token}.dpage` });
    const title = page.getByLabel("Page title");
    await title.fill(`Dup ${token}`);
    await title.blur();
    await expect(page.getByText(`is “Dup ${token} (2)”`)).toBeVisible();
    await expect(title).toHaveValue(`Dup ${token} (2)`);
    await page.waitForTimeout(1500);
    await expect(title).toHaveValue(`Dup ${token} (2)`);
  });
});

test.describe("Open today", () => {
  test("puts the caret in the entry so typing lands without a click", async ({ page }) => {
    await openSignedIn(page, "/pages/today");
    await expect(page.getByTestId("page-editor-surface")).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(400);
    await page.keyboard.type(`Typed straight away ${token}`, { delay: 15 });
    const id = new URL(page.url()).pathname.split("/").pop() ?? "";
    await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain(`Typed straight away ${token}`);
  });
});

test.describe("Page menu and chrome", () => {
  test("the page menu leads with page actions, hides the extension and shows no file size", async ({ page }) => {
    await openPage(page, `Menu ${token}`);
    await page.locator("[data-docked-bar]").getByRole("button", { name: "More", exact: true }).click();
    const menu = page.getByRole("menu", { name: `Actions for Menu ${token}` });
    await expect(menu).toBeVisible();
    await expect(menu).not.toContainText(".dpage");
    const names = await menu.getByRole("menuitem").evaluateAll((els) => els.map((el) => (el.textContent ?? "").trim()));
    expect(names.slice(0, 3).map((n) => n.replace(/F2|Del/g, ""))).toEqual(["Share", "Star", "Add subpage"]);
    expect(names).not.toContain("Open");
    expect(names).not.toContain("Download");
    await menu.getByRole("menuitem", { name: "More", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "Download" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("stage-summary")).toHaveCount(0);
  });

  test("Escape in the find bar puts the caret back in the text", async ({ page }) => {
    const id = await openPage(page, `Find ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    await page.keyboard.type("Alpha beta gamma", { delay: 15 });
    await page.keyboard.press("Control+f");
    await page.getByRole("search").getByRole("textbox").fill("beta");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("search")).toHaveCount(0);
    await page.keyboard.type(" delta", { delay: 15 });
    await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain("Alpha beta gamma delta");
  });
});
