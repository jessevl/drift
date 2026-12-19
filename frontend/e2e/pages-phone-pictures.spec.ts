/**
 * @file pages-phone-pictures.spec.ts
 * @description End-to-end tests of pages on a phone (390x844, touch): the Pages home cards' "…" is a shown 44 px target, and one tap on an empty picture block's "Add an image" opens the file picker, with "Image link" beside it for a picture from the web.
 */
import { expect, test } from "@playwright/test";
import { cleanUp, createItem, uniqueToken } from "./page-helpers";
import { openSignedIn } from "./test-config";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

test("the Pages home's “…” on a card is shown and 44 px on a touch screen", async ({ page }) => {
  await openSignedIn(page, "/drive");
  await createItem(page, { type: "page", name: `Card ${token}.dpage` });
  await page.goto("/pages");
  const button = page.getByRole("button", { name: `Actions for Card ${token}` }).first();
  await expect(button).toBeVisible({ timeout: 15_000 });
  const box = await button.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  expect(await button.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
});

test("one tap on an empty picture block's “Add an image” opens the file picker; “Image link” opens the link tab", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const image = { id: "i", type: "Image", meta: { order: 0, depth: 0 }, value: [{ id: "ie", type: "image", children: [{ text: "" }], props: { src: null, alt: null, srcSet: null, bgColor: null, fit: "contain", sizes: { width: 650, height: 500 }, nodeType: "void" } }] };
  const id = await createItem(page, { type: "page", name: `Picture ${token}.dpage`, doc: { i: image } });
  await page.goto(`/i/${id}`);
  const add = page.getByRole("button", { name: "Add an image" });
  await expect(add).toBeVisible({ timeout: 15_000 });
  const box = await add.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 5000 }), add.tap()]);
  expect(chooser.isMultiple()).toBe(false);
  const link = page.getByRole("button", { name: "Image link" });
  expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await link.tap();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("textbox").first()).toBeVisible();
});
