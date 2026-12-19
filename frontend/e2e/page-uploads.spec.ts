/**
 * @file page-uploads.spec.ts
 * @description Pasting an image into a page while offline: it shows from the upload queue at once, uploads when the connection returns, and after a reload the document holds an `asset:<sha>` reference served from /api/blobs.
 * Why its own file: it leaves bytes in the workspace's storage meter, which the visual snapshots show, so the playwright config runs files named *uploads.spec.ts after the visual project.
 */
import { expect, test } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import { PAGE_IMAGE, cleanUp, docOf, firstBlockText, openPage, pasteFiles, uniqueToken } from "./page-helpers";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

/** A 1x1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

// The first block's text, in either page editor (page-helpers firstBlockText).
const editorOf = firstBlockText;

test("an image pasted offline shows at once, uploads when back online, and is an asset reference after a reload", async ({
  page,
  context,
}) => {
  const id = await openPage(page, `Editor spec ${token}`);
  await editorOf(page).click();

  await context.setOffline(true);
  await pasteFiles(page, [{ name: "dot.png", type: "image/png", base64: PNG.toString("base64") }]);

  const image = page.locator(`${PAGE_IMAGE} img`).first();
  await expect(image).toBeVisible({ timeout: 10_000 });
  expect(await image.getAttribute("src")).toMatch(/^blob:/);

  await context.setOffline(false);
  await expect
    .poll(() => docOf(page, id), { timeout: 30_000 })
    .toMatch(/asset:[0-9a-f]{64}/);

  await page.reload();
  const reloaded = page.locator(`${PAGE_IMAGE} img`).first();
  await expect(reloaded).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect
    .poll(async () => reloaded.getAttribute("src"), { timeout: 15_000 })
    .toMatch(/\/api\/blobs\/[0-9a-f]{64}/);
});

test("Save to drive turns an uploaded image into an embed of a file, and Make inline copy turns it back", async ({
  page,
}) => {
  const id = await openPage(page, `Convert spec ${token}`);
  await editorOf(page).click();
  await pasteFiles(page, [{ name: `dot-${token}.png`, type: "image/png", base64: PNG.toString("base64") }]);
  await expect(page.locator(`${PAGE_IMAGE} img`).first()).toBeVisible({ timeout: 10_000 });
  // Saving to the drive needs the asset on the server: wait for the saved reference.
  await expect
    .poll(() => docOf(page, id), { timeout: 30_000 })
    .toMatch(/asset:[0-9a-f]{64}/);

  await page.locator(PAGE_IMAGE).first().hover();
  await page.getByRole("button", { name: "Save to drive", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Save to drive" });
  await dialog.getByText("Drive", { exact: true }).click();
  await dialog.getByRole("button", { name: /^Choose/ }).click();

  // The block is now an embed of the new file.
  const embed = page.getByTestId("item-embed");
  await expect(embed).toBeVisible({ timeout: 15_000 });
  await expect(embed).toContainText(`dot-${token}`);
  await expect(page.locator(PAGE_IMAGE)).toHaveCount(0);
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain("ItemEmbed");

  await embed.getByRole("button", { name: "Make inline copy" }).click();
  await expect(page.locator(`${PAGE_IMAGE} img`).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("item-embed")).toHaveCount(0);
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toMatch(/asset:[0-9a-f]{64}/);
});
