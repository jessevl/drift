/**
 * @file page-editor-uploads.spec.ts
 * @description The image block of the page editor on real pages: one press on an empty block's "Add an image" opens the
 * file chooser (one file) and the picture shows and is stored as an `asset:` reference; "Image link" opens the link tab; the toolbar
 * aligns, sets the alt text and deletes; a side handle resizes it; a picture that cannot load shows its host and Retry; Save to
 * drive makes it an embed of a file and Make inline copy turns it back; a pasted picture file goes in under the line; one pasted offline
 * shows at once from the upload queue and is an `asset:` reference once back online; on a phone the targets are 44 px and a wide picture fits.
 * Why its own file: it leaves bytes in the workspace's storage meter (see page-uploads.spec).
 */
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem, docOf, uniqueToken } from "./page-helpers";

test.setTimeout(90_000);

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

/** A PNG of this size, drawn by the page. */
async function png(page: Page, width: number, height: number): Promise<Buffer> {
  const url = await page.evaluate(([w, h]) => {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const context = canvas.getContext("2d");
    if (context) {
      context.fillStyle = "#3a7";
      context.fillRect(0, 0, w, h);
    }
    return canvas.toDataURL("image/png");
  }, [width, height] as const);
  return Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
}

type Block = { id: string; type: string; meta: { order: number; depth: number; align?: string }; value: Array<{ type: string; props: Record<string, unknown> }> };

const emptyImage = (id: string, order: number) => ({
  id,
  type: "Image",
  meta: { order, depth: 0 },
  value: [{ id: `${id}-e`, type: "image", children: [{ text: "" }], props: { src: null, alt: null, srcSet: null, bgColor: null, fit: "contain", sizes: { width: 650, height: 500 }, nodeType: "void" } }],
});
const paragraph = (id: string, order: number, text: string) => ({ id, type: "Paragraph", meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: "paragraph", children: [{ text }], props: { nodeType: "block" } }] });

async function openNext(page: Page, doc: Record<string, unknown>): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Images ${token}.dpage`, doc });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  return id;
}

async function stored(page: Page, id: string): Promise<Block[]> {
  const doc = JSON.parse(await docOf(page, id)) as Record<string, Block>;
  return Object.values(doc).sort((a, b) => a.meta.order - b.meta.order);
}

/** Puts a picture in the empty image block through its "Add an image" button and waits until it is stored on the server. */
async function addPicture(page: Page, id: string, name: string, width = 400, height = 200): Promise<void> {
  const buffer = await png(page, width, height);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 5000 }), page.getByRole("button", { name: "Add an image" }).click()]);
  expect(chooser.isMultiple()).toBe(false);
  await chooser.setFiles({ name, mimeType: "image/png", buffer });
  await expect(page.getByTestId("image-block").locator("img")).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => docOf(page, id), { timeout: 30_000 }).toMatch(/asset:[0-9a-f]{64}/);
}

test("one press on “Add an image” opens the chooser and the picture is stored; the toolbar aligns, sets the alt text, resizes and deletes", async ({ page }) => {
  const id = await openNext(page, { i: emptyImage("i", 0), p: paragraph("p", 1, "after") });
  await addPicture(page, id, `dot-${token}.png`);
  const picture = (await stored(page, id))[0]?.value[0]?.props;
  expect(picture).toMatchObject({ alt: `dot ${token}`, name: `dot-${token}.png`, width: 400, height: 200, fit: "contain", sizes: { width: 400, height: 200 } });

  const block = page.getByTestId("image-block");
  await block.hover();
  await page.getByRole("button", { name: "Alignment: center" }).click();
  await expect.poll(async () => (await stored(page, id))[0]?.meta.align).toBe("right");

  await block.hover();
  await page.getByRole("button", { name: "Alt text" }).click();
  await page.getByRole("textbox", { name: "Alternative text" }).fill("A tiny picture");
  await page.getByRole("button", { name: "Update" }).click();
  await expect.poll(async () => (await stored(page, id))[0]?.value[0]?.props.alt).toBe("A tiny picture");

  // The left handle widens it, by twice the pointer's move: it grows on both sides.
  const shown = await block.locator("img").boundingBox();
  expect(shown).not.toBeNull();
  if (shown) {
    await block.hover();
    await page.mouse.move(shown.x + 3, shown.y + shown.height / 2);
    await page.mouse.down();
    await page.mouse.move(shown.x - 60, shown.y + shown.height / 2, { steps: 5 });
    await page.mouse.up();
  }
  const widthStored = async () => ((await stored(page, id))[0]?.value[0]?.props.sizes as { width: number } | undefined)?.width ?? 0;
  await expect.poll(widthStored).toBeGreaterThan((shown?.width ?? 0) + 40);

  await block.hover();
  await page.getByRole("button", { name: "Delete image" }).click();
  await expect.poll(async () => (await stored(page, id)).map((b) => b.type)).toEqual(["Paragraph"]);
});

test("“Image link” opens the link tab, and a picture that cannot load shows its host and Retry", async ({ page }) => {
  const id = await openNext(page, { i: emptyImage("i", 0) });
  await page.getByRole("button", { name: "Image link" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder("Paste image link...").fill("https://broken.invalid/photo.png");
  await dialog.getByRole("button", { name: "Embed image" }).click();
  await expect(page.getByTestId("image-failed")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("image-failed")).toContainText("broken.invalid");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect.poll(async () => (await stored(page, id))[0]?.value[0]?.props.src).toBe("https://broken.invalid/photo.png");
});

test("Save to drive turns an uploaded picture into an embed of a file, and Make inline copy turns it back", async ({ page }) => {
  const id = await openNext(page, { i: emptyImage("i", 0), p: paragraph("p", 1, "after") });
  await addPicture(page, id, `save-${token}.png`);
  await page.getByTestId("image-block").hover();
  await page.getByRole("button", { name: "Save to drive", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Save to drive" });
  await dialog.getByText("Drive", { exact: true }).click();
  await dialog.getByRole("button", { name: /^Choose/ }).click();

  const embed = page.getByTestId("item-embed");
  await expect(embed).toBeVisible({ timeout: 15_000 });
  await expect(embed).toContainText(`save-${token}`);
  await expect(page.getByTestId("image-block")).toHaveCount(0);
  await expect.poll(async () => (await stored(page, id)).map((b) => b.type), { timeout: 15_000 }).toEqual(["ItemEmbed", "Paragraph"]);

  await embed.getByRole("button", { name: "Make inline copy" }).click();
  await expect(page.getByTestId("image-block").locator("img")).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await stored(page, id)).map((b) => b.type), { timeout: 15_000 }).toEqual(["Image", "Paragraph"]);
});

test("a pasted picture file goes in under the line, centred, and is stored", async ({ page }) => {
  const id = await openNext(page, { p: paragraph("p", 0, "before"), q: paragraph("q", 1, "after") });
  await page.locator('[data-yoopta-block-id="p"]').click();
  await page.keyboard.press("End");
  const base64 = (await png(page, 300, 150)).toString("base64");
  await page.evaluate(([data, name]) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], name, { type: "image/png" }));
    document.querySelector('[data-slate-editor="true"]')?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, [base64, `pasted-${token}.png`] as const);
  await expect(page.getByTestId("image-block").locator("img")).toBeVisible({ timeout: 10_000 });
  await expect.poll(async () => (await stored(page, id)).map((b) => [b.type, b.meta.align ?? null]), { timeout: 30_000 }).toEqual([["Paragraph", null], ["Image", "center"], ["Paragraph", null]]);
  await expect.poll(() => docOf(page, id), { timeout: 30_000 }).toMatch(/asset:[0-9a-f]{64}/);
});

test("a picture pasted offline shows at once, uploads when back online, and is an asset reference after a reload", async ({ page, context }) => {
  const id = await openNext(page, { p: paragraph("p", 0, "before") });
  await page.locator('[data-yoopta-block-id="p"]').click();
  await page.keyboard.press("End");
  const base64 = (await png(page, 40, 20)).toString("base64");
  await context.setOffline(true);
  await page.evaluate(([data, name]) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], name, { type: "image/png" }));
    document.querySelector('[data-slate-editor="true"]')?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, [base64, `offline-${token}.png`] as const);
  const image = page.getByTestId("image-block").locator("img").first();
  await expect(image).toBeVisible({ timeout: 10_000 });
  expect(await image.getAttribute("src")).toMatch(/^blob:/);

  await context.setOffline(false);
  await expect.poll(() => docOf(page, id), { timeout: 30_000 }).toMatch(/asset:[0-9a-f]{64}/);
  await page.reload();
  const reloaded = page.getByTestId("image-block").locator("img").first();
  await expect(reloaded).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect.poll(async () => reloaded.getAttribute("src"), { timeout: 15_000 }).toMatch(/\/api\/blobs\/[0-9a-f]{64}/);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("one tap on “Add an image” opens the chooser; its buttons are 44 px; a wide picture fits the text column", async ({ page }) => {
    const id = await openNext(page, { i: emptyImage("i", 0) });
    const add = page.getByRole("button", { name: "Add an image" });
    expect((await add.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect((await page.getByRole("button", { name: "Image link" }).boundingBox())?.height).toBeGreaterThanOrEqual(44);
    const buffer = await png(page, 1600, 400);
    const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 5000 }), add.tap()]);
    expect(chooser.isMultiple()).toBe(false);
    await chooser.setFiles({ name: `wide-${token}.png`, mimeType: "image/png", buffer });
    await expect(page.getByTestId("image-block").locator("img")).toBeVisible({ timeout: 10_000 });
    // Stored 896 px wide (the widest it is shown); on a phone it scales to the column.
    await expect.poll(() => docOf(page, id), { timeout: 30_000 }).toMatch(/asset:/);
    expect((await stored(page, id))[0]?.value[0]?.props.sizes).toEqual({ width: 896, height: 224 });
    const surface = await page.getByTestId("page-editor-surface").boundingBox();
    const picture = await page.getByTestId("image-block").locator("img").boundingBox();
    expect(picture && surface && picture.x + picture.width).toBeLessThanOrEqual((surface?.x ?? 0) + (surface?.width ?? 0) + 1);
  });
});
