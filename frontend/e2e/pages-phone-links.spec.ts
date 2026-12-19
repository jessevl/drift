/**
 * @file pages-phone-links.spec.ts
 * @description End-to-end tests of pages on a touch phone (390 x 844): a tap on an inline link shows its card (name, Open, Copy link) and Open follows it, and the editor bar's buttons keep one size whether active or not.
 */
import { expect, test } from "@playwright/test";
import { cleanUp, createItem, expectCaretInBlock, openPage, uniqueToken } from "./page-helpers";
import { TIMEOUTS, openSignedIn } from "./test-config";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

test("a tap on an inline link shows its card; Open follows it", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const target = await createItem(page, { type: "page", name: `Target ${token}.dpage` });
  const doc = {
    a: {
      id: "a",
      type: "Paragraph",
      meta: { order: 0, depth: 0 },
      value: [
        {
          id: "p",
          type: "paragraph",
          children: [
            { text: "See " },
            { id: "l", type: "link", props: { url: `/i/${target}`, target: "_self", rel: "noopener noreferrer", title: "", nodeType: "inline" }, children: [{ text: "the target" }] },
            { text: " now" },
          ],
          props: { nodeType: "block" },
        },
      ],
    },
  };
  const host = await createItem(page, { type: "page", name: `Host ${token}.dpage`, doc });
  await page.goto(`/i/${host}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible({ timeout: TIMEOUTS.navigation });
  await page.getByRole("link", { name: "the target" }).tap();
  const card = page.getByTestId("link-card");
  await expect(card).toBeVisible();
  await expect(card).toContainText(`Target ${token}`);
  await expect(card.getByRole("button", { name: "Copy link" })).toBeVisible();
  await card.getByRole("button", { name: "Open" }).tap();
  await expect(page).toHaveURL(new RegExp(`/i/${target}`));
});

test("the editor bar's buttons are all 44 px, active or not", async ({ page }) => {
  await openPage(page, `Bar ${token}`);
  await page.getByTestId("page-editor-trailing-space").tap();
  await expectCaretInBlock(page);
  const bar = page.getByRole("toolbar", { name: "Text formatting" });
  await expect(bar).toBeVisible();
  await bar.getByRole("button", { name: "To-do list" }).tap();
  await expect(bar.getByRole("button", { name: "To-do list" })).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(400);
  for (const name of ["Text styles", "To-do list", "Add a photo", "Undo", "Redo", "Add a block"]) {
    const box = await bar.getByRole("button", { name }).boundingBox();
    expect(box?.width, name).toBe(44);
    expect(box?.height, name).toBe(44);
  }
});
