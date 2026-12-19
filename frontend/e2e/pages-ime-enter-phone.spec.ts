/**
 * @file pages-ime-enter-phone.spec.ts
 * @description Enter from an Android soft keyboard in a page (390x844, touch, an Android browser): while a word is being composed the
 * keyboard sends keydown as keyCode 229 and the break only as a `beforeinput` `insertParagraph`. That Enter makes the new block and puts
 * the caret in it, as a hardware Enter does, so the keyboard stays up and the next word lands on the new line (setup/softKeyboard.ts).
 * Backspace in an empty line (sent only as `deleteContentBackward`) and Enter in an empty list item move the caret without the page
 * ever being left with no focused field, which would close a phone's keyboard (createDriftEditor deleteBlock, setup/enterShortcuts.ts).
 */
import { expect, test, type Page } from "@playwright/test";
import { PAGE_BLOCKS, blockTextOf, caretBlockId, cleanUp, createItem, docOf, expectCaretInBlock, uniqueToken } from "./page-helpers";
import { openSignedIn } from "./test-config";

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
});

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

const paragraph = (id: string, order: number, text: string) => ({ id, type: "Paragraph", meta: { order, depth: 0 }, value: [{ id: `${id}e`, type: "paragraph", children: [{ text }], props: { nodeType: "block" } }] });

/** Enter as an Android keyboard sends it while composing: an unidentified keydown, then the break as `beforeinput`. Returns whether the break was cancelled. */
async function imeEnter(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const target = document.activeElement as HTMLElement;
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Unidentified", bubbles: true, cancelable: true }));
    return !target.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertParagraph", bubbles: true, cancelable: true }));
  });
}

const bullet = (id: string, order: number, text: string) => ({ id, type: "BulletedList", meta: { order, depth: 0 }, value: [{ id: `${id}e`, type: "bulleted-list", children: [{ text }], props: { nodeType: "block" } }] });

/**
 * Records every moment the focus left a line for nothing (the body), and every line the caret went to after this call. The caret's
 * line is the selection's (the editor keeps the focus on the page), so it is read
 * the same way in both editors.
 */
async function watchFocus(page: Page) {
  await page.evaluate(() => {
    const caretLine = () => {
      const anchor = window.getSelection()?.anchorNode ?? null;
      const element = anchor instanceof Element ? anchor : (anchor?.parentElement ?? null);
      return element?.closest("[data-yoopta-block-id]")?.getAttribute("data-yoopta-block-id") ?? null;
    };
    const seen = { lostToBody: 0, lines: [] as string[] };
    (window as unknown as { __focus: typeof seen }).__focus = seen;
    let last = caretLine();
    document.addEventListener("focusout", (event) => { if (!(event as FocusEvent).relatedTarget) seen.lostToBody++; }, true);
    document.addEventListener("selectionchange", () => {
      const now = caretLine();
      if (now && now !== last) seen.lines.push(now);
      if (now) last = now;
    });
  });
  return () => page.evaluate(() => (window as unknown as { __focus: { lostToBody: number; lines: string[] } }).__focus);
}

const focusedBlock = caretBlockId;

test("a soft keyboard's Enter at the end of a line opens a new block with the caret in it", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Ime ${token}.dpage`, doc: { a: paragraph("a", 0, "First line") } });
  await page.goto(`/i/${id}`);
  const line = page.locator(blockTextOf("a")).first();
  await line.waitFor({ timeout: 15_000 });
  await line.tap();
  await expectCaretInBlock(page);
  await page.keyboard.press("End");

  expect(await imeEnter(page)).toBe(true);
  await expect.poll(() => focusedBlock(page)).not.toBe("a");
  await expect.poll(() => focusedBlock(page)).not.toBeNull();
  await page.keyboard.type("Second line");

  const blocks = page.locator("[data-yoopta-block-id]");
  await expect(blocks).toHaveCount(2);
  await expect(blocks.nth(0)).toHaveText("First line");
  await expect(blocks.nth(1)).toHaveText("Second line");
  await expect.poll(() => docOf(page, id), { timeout: 10_000 }).toContain("Second line");
});

test("a soft keyboard's Enter inside a line splits it, and the caret goes to the second half", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Ime split ${token}.dpage`, doc: { a: paragraph("a", 0, "HelloWorld") } });
  await page.goto(`/i/${id}`);
  const line = page.locator(blockTextOf("a")).first();
  await line.waitFor({ timeout: 15_000 });
  await line.tap();
  await expectCaretInBlock(page);
  await page.keyboard.press("End");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");

  expect(await imeEnter(page)).toBe(true);
  await expect.poll(() => focusedBlock(page)).not.toBe("a");
  await page.keyboard.type("Big ");

  const blocks = page.locator("[data-yoopta-block-id]");
  await expect(blocks).toHaveCount(2);
  await expect(blocks.nth(0)).toHaveText("Hello");
  await expect(blocks.nth(1)).toHaveText("Big World");
});

test("a break right after a real Enter key is left to the browser and Slate, not replayed as a second Enter", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Ime once ${token}.dpage`, doc: { a: paragraph("a", 0, "Only one") } });
  await page.goto(`/i/${id}`);
  const line = page.locator(blockTextOf("a")).first();
  await line.waitFor({ timeout: 15_000 });
  await line.tap();
  await expectCaretInBlock(page);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect.poll(() => focusedBlock(page)).not.toBe("a");
  await expect(page.locator("[data-yoopta-block-id]")).toHaveCount(2);
  // The keydown was the Enter (where an editor lets one through, its break follows it): the break is not taken and replayed.
  const cancelled = await page.evaluate(() => !(document.activeElement as HTMLElement).dispatchEvent(new InputEvent("beforeinput", { inputType: "insertParagraph", bubbles: true, cancelable: true })));
  expect(cancelled).toBe(false);
});

test("Backspace in an empty line, as Android sends it, removes the line and keeps the focus on the line above", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Ime back ${token}.dpage`, doc: { a: bullet("a", 0, "Alpha"), b: bullet("b", 1, "") } });
  await page.goto(`/i/${id}`);
  const empty = page.locator(blockTextOf("b")).first();
  await empty.waitFor({ timeout: 15_000 });
  await empty.tap();
  await expect.poll(() => focusedBlock(page)).toBe("b");
  const focus = await watchFocus(page);

  // An empty line holds only Slate's zero-width space: the keyboard sends no Backspace key, only the input.
  await page.evaluate(() => {
    const target = document.activeElement as HTMLElement;
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Unidentified", keyCode: 229, bubbles: true, cancelable: true }));
    target.dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", bubbles: true, cancelable: true }));
  });
  await expect(page.locator("[data-yoopta-block-id]")).toHaveCount(1);
  await expect.poll(() => focusedBlock(page)).toBe("a");
  await page.keyboard.type("xy");

  await expect(page.locator('[data-yoopta-block-id="a"]')).toHaveText("Alphaxy");
  expect(await focus()).toEqual({ lostToBody: 0, lines: ["a"] });
});

test("Enter in an empty bullet makes it a paragraph in place, without the caret visiting the line above", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Ime exit ${token}.dpage`, doc: { a: bullet("a", 0, "Alpha"), b: bullet("b", 1, "") } });
  await page.goto(`/i/${id}`);
  const empty = page.locator(blockTextOf("b")).first();
  await empty.waitFor({ timeout: 15_000 });
  await empty.tap();
  await expect.poll(() => focusedBlock(page)).toBe("b");
  const focus = await watchFocus(page);

  await page.keyboard.press("Enter");
  // The empty bullet is a paragraph now: one bullet is left.
  await expect(page.locator(`${PAGE_BLOCKS} [data-element-type="bulleted-list"]`)).toHaveCount(1);
  await expect.poll(() => focusedBlock(page)).not.toBe("a");
  await page.keyboard.type("Plain");

  const blocks = page.locator("[data-yoopta-block-id]");
  await expect(blocks).toHaveCount(2);
  await expect(blocks.nth(0)).toHaveText("Alpha");
  await expect(blocks.nth(1)).toHaveText("Plain");
  const typeOfPlain = async () => {
    const doc = JSON.parse(await docOf(page, id)) as Record<string, { type: string; value: unknown }>;
    return Object.values(doc).find((block) => JSON.stringify(block.value).includes("Plain"))?.type ?? null;
  };
  await expect.poll(typeOfPlain, { timeout: 10_000 }).toBe("Paragraph");
  const seen = await focus();
  expect(seen.lostToBody).toBe(0);
  expect(seen.lines).not.toContain("a");
});
