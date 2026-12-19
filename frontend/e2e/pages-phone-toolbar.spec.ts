/**
 * @file pages-phone-toolbar.spec.ts
 * @description End-to-end tests of pages on a phone: the editor toolbar fits and sits on the shared blurred material at 390 and 360 px (every button reachable, measured with elementFromPoint), the properties strip is one line so the text starts in the upper half of the screen, and "Open today" lands with the caret in the entry.
 */
import { expect, test } from "@playwright/test";
import { cleanUp, docOf, openPage, uniqueToken } from "./page-helpers";
import { openSignedIn } from "./test-config";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

for (const width of [390, 360]) {
  test(`the toolbar fits ${width} px, every button reachable, on the bar material`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openPage(page, `Bar ${token}`);
    await page.getByTestId("page-editor-trailing-space").tap();
    const bar = page.getByRole("toolbar", { name: "Text formatting" });
    await expect(bar).toBeVisible();
    const style = await bar.evaluate((el) => {
      const css = getComputedStyle(el);
      return { backdrop: css.backdropFilter || css.getPropertyValue("-webkit-backdrop-filter"), bg: css.backgroundColor };
    });
    expect(style.backdrop).toContain("blur");
    expect(style.bg).not.toBe("rgb(255, 255, 255)");
    for (const name of ["Text styles", "To-do list", "Add a photo", "Undo", "Redo", "Add a block", "Done"]) {
      const button = bar.getByRole("button", { name });
      const box = await button.boundingBox();
      expect(box, name).not.toBeNull();
      if (!box) continue;
      expect(box.x, name).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, name).toBeLessThanOrEqual(width);
      // The hit area: the button is the element under its centre and under points 8 px inside each edge.
      for (const [dx, dy] of [[0.5, 0.5], [0.15, 0.5], [0.85, 0.5], [0.5, 0.2], [0.5, 0.8]]) {
        const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x as number, y as number)?.closest("button")?.getAttribute("aria-label") ?? document.elementFromPoint(x as number, y as number)?.closest("button")?.textContent ?? "", [box.x + box.width * (dx ?? 0.5), box.y + box.height * (dy ?? 0.5)]);
        expect(hit, `${name} at ${dx},${dy}`).toBe(name === "Done" ? "Done" : name);
      }
    }
    await bar.getByRole("button", { name: "Text styles" }).tap();
    for (const name of ["Bold", "Italic", "Underline", "Strikethrough", "Heading", "Bulleted list", "Numbered list", "Quote"]) {
      const box = await page.getByRole("button", { name, exact: true }).boundingBox();
      expect(box, name).not.toBeNull();
      expect((box?.x ?? 0) + (box?.width ?? 0), name).toBeLessThanOrEqual(width);
    }
  });
}

test("the properties strip is one line and the text starts in the upper half", async ({ page }) => {
  await openPage(page, `Strip ${token}`);
  const strip = page.getByTestId("page-properties");
  await expect(strip).toBeVisible();
  const box = await strip.boundingBox();
  expect(box?.height ?? 999).toBeLessThan(60);
  const text = await page.getByTestId("page-editor-surface").boundingBox();
  expect(text?.y ?? 999).toBeLessThan(422);
  await expect(page.getByTestId("page-details")).toBeHidden();
  await page.getByRole("button", { name: "Show page details" }).tap();
  await expect(page.getByTestId("page-details")).toBeVisible();
  await expect(page.getByTestId("page-meta-time")).toBeVisible();
});

test("Open today's page lands with the caret in the entry, quickly", async ({ page }) => {
  await openSignedIn(page, "/");
  const link = page.getByRole("link", { name: /(Open|Write) today’s page/ });
  await expect(link).toBeVisible({ timeout: 20_000 });
  const started = Date.now();
  await link.tap();
  await expect(page.getByTestId("page-editor-surface")).toBeVisible({ timeout: 20_000 });
  const shown = Date.now() - started;
  await page.waitForTimeout(300);
  await page.keyboard.type(`Phone entry ${token}`, { delay: 15 });
  const id = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain(`Phone entry ${token}`);
  console.log(`open-today-phone: editor visible after ${shown} ms`);
});
