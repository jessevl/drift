/**
 * @file page-editor-phone-bar.spec.ts
 * @description The phone toolbar of the page editor on a touch phone: it
 * comes up while the page has focus in place of the tab bar, fits 390 and 360 px on the blurred bar material with every button
 * reachable and 44 px, its add button opens the slash menu on a new line (also on the empty line at the caret), Text styles turns
 * the line into a heading, To-do into a to-do and back, Undo and Redo work, the slash menu sits above the bar, and Done puts it
 * away without adding a line.
 */
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem, docOf, uniqueToken } from "./page-helpers";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
test.setTimeout(90_000);

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

const SAVED = { timeout: 15_000 };
const TEXT = "Quick brown fox";

type Stored = Record<string, { type: string; meta: { order: number }; value: Array<{ children?: Array<{ text?: string }> }> }>;

/** A tap on the click area under the page; Slate focuses the page a task later, as a person's first key would find it. */
async function tapTrailing(page: Page): Promise<void> {
  await page.getByTestId("page-editor-trailing-space").tap();
  await expect(page.getByRole("textbox", { name: "Page content" })).toBeFocused();
}

async function openNext(page: Page): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Phone ${token}.dpage` });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  return id;
}

async function stored(page: Page, id: string): Promise<Array<[string, string]>> {
  const raw = await docOf(page, id);
  const blocks = raw ? (JSON.parse(raw) as Stored | null) : null;
  return Object.values(blocks ?? {})
    .sort((a, b) => a.meta.order - b.meta.order)
    .map((b) => [b.type, b.value.flatMap((node) => node.children ?? []).map((leaf) => leaf.text ?? "").join("")]);
}

const barOf = (page: Page) => page.getByRole("toolbar", { name: "Text formatting" });

test("shows while editing, adds a block from its menu and goes away on Done", async ({ page }) => {
  const id = await openNext(page);
  const bar = barOf(page);
  const tabs = page.getByTestId("phone-tabs");
  await tapTrailing(page);
  await expect(bar).toBeVisible();
  await expect(tabs).toHaveCount(0);
  await page.keyboard.type("First line");

  await bar.getByRole("button", { name: "Add a block" }).tap();
  const menu = page.getByRole("listbox", { name: "Insert a block" });
  await expect(menu.getByText("Bulleted list")).toBeVisible();
  // The menu sits above the bar (and the keyboard over it).
  const menuBox = await page.getByTestId("slash-frame").boundingBox();
  const barBox = await bar.boundingBox();
  expect(menuBox && barBox && menuBox.y + menuBox.height <= barBox.y + 1).toBe(true);
  await page.keyboard.type("h2");
  await expect(menu.getByRole("option", { selected: true })).toContainText("Heading 2");
  await page.keyboard.press("Enter");
  await page.keyboard.type("A heading");
  await expect(page.getByRole("heading", { name: "A heading" })).toBeVisible();

  await bar.getByRole("button", { name: "Done" }).tap();
  await expect(bar).toHaveCount(0);
  await expect(tabs).toBeVisible();
  await expect.poll(() => stored(page, id), SAVED).toEqual([["Paragraph", "First line"], ["HeadingTwo", "A heading"]]);

  await page.getByText("First line").tap();
  await expect(bar).toBeVisible();
});

for (const width of [390, 360]) {
  test(`fits ${width} px, every button reachable and 44 px, on the bar material`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openNext(page);
    await tapTrailing(page);
    const bar = barOf(page);
    await expect(bar).toBeVisible();
    const style = await bar.evaluate((el) => {
      const css = getComputedStyle(el);
      return { backdrop: css.backdropFilter || css.getPropertyValue("-webkit-backdrop-filter"), bg: css.backgroundColor };
    });
    expect(style.backdrop).toContain("blur");
    expect(style.bg).not.toBe("rgb(255, 255, 255)");
    for (const name of ["Text styles", "To-do list", "Add a photo", "Undo", "Redo", "Add a block", "Done"]) {
      const box = await bar.getByRole("button", { name }).boundingBox();
      expect(box, name).not.toBeNull();
      if (!box) continue;
      expect(box.x + box.width, name).toBeLessThanOrEqual(width);
      if (name !== "Done") expect([box.width, box.height], name).toEqual([44, 44]);
      for (const [dx, dy] of [[0.5, 0.5], [0.15, 0.5], [0.85, 0.5], [0.5, 0.2], [0.5, 0.8]]) {
        const hit = await page.evaluate(([x, y]) => {
          const button = document.elementFromPoint(x as number, y as number)?.closest("button");
          return button?.getAttribute("aria-label") ?? button?.textContent ?? "";
        }, [box.x + box.width * (dx ?? 0.5), box.y + box.height * (dy ?? 0.5)]);
        expect(hit, `${name} at ${dx},${dy}`).toBe(name);
      }
    }
    await bar.getByRole("button", { name: "Text styles" }).tap();
    const styles = page.getByRole("group", { name: "Text styles" });
    for (const name of ["Bold", "Italic", "Underline", "Strikethrough", "Heading", "Bulleted list", "Numbered list", "Quote"]) {
      const box = await styles.getByRole("button", { name, exact: true }).boundingBox();
      expect(box, name).not.toBeNull();
      expect((box?.x ?? 0) + (box?.width ?? 0), name).toBeLessThanOrEqual(width);
    }
  });
}

for (const delay of [0, 15, 40]) {
  test(`Heading from Text styles, then typing at ${delay} ms per key`, async ({ page }) => {
    const id = await openNext(page);
    await tapTrailing(page);
    await barOf(page).getByRole("button", { name: "Text styles" }).tap();
    await page.getByRole("group", { name: "Text styles" }).getByRole("button", { name: "Heading" }).tap();
    await page.keyboard.type(TEXT, { delay });
    await expect.poll(() => stored(page, id), SAVED).toEqual([["HeadingTwo", TEXT]]);
  });

  test(`To-do, then typing at ${delay} ms per key; the button is pressed and gives the line back`, async ({ page }) => {
    const id = await openNext(page);
    await tapTrailing(page);
    const todo = barOf(page).getByRole("button", { name: "To-do list" });
    await todo.tap();
    await page.keyboard.type(TEXT, { delay });
    await expect.poll(() => stored(page, id), SAVED).toEqual([["TodoList", TEXT]]);
    await expect(todo).toHaveAttribute("aria-pressed", "true");
    await todo.tap();
    await expect.poll(() => stored(page, id), SAVED).toEqual([["Paragraph", TEXT]]);
  });

  test(`Paragraph (add a block) at ${delay} ms per key`, async ({ page }) => {
    const id = await openNext(page);
    await tapTrailing(page);
    await page.keyboard.type("First");
    await barOf(page).getByRole("button", { name: "Add a block" }).tap();
    await page.getByRole("option", { name: /^Text/ }).first().tap();
    await page.keyboard.type(TEXT, { delay });
    await expect.poll(() => stored(page, id), SAVED).toEqual([["Paragraph", "First"], ["Paragraph", TEXT]]);
  });
}

test("Undo and Redo on the bar; Bold from Text styles marks what is typed next", async ({ page }) => {
  const id = await openNext(page);
  await tapTrailing(page);
  const bar = barOf(page);
  await page.keyboard.type("Hello");
  await bar.getByRole("button", { name: "To-do list" }).tap();
  await expect.poll(() => stored(page, id), SAVED).toEqual([["TodoList", "Hello"]]);
  await bar.getByRole("button", { name: "Undo" }).tap();
  await expect.poll(() => stored(page, id), SAVED).toEqual([["Paragraph", "Hello"]]);
  await bar.getByRole("button", { name: "Redo" }).tap();
  await expect.poll(() => stored(page, id), SAVED).toEqual([["TodoList", "Hello"]]);

  await bar.getByRole("button", { name: "Text styles" }).tap();
  await page.getByRole("group", { name: "Text styles" }).getByRole("button", { name: "Bold" }).tap();
  await page.keyboard.type(" world");
  await expect(page.getByTestId("page-editor").locator("strong")).toHaveText(" world");
});

test("the add button on an empty line opens the menu there without adding one", async ({ page }) => {
  const id = await openNext(page);
  await tapTrailing(page);
  await barOf(page).getByRole("button", { name: "Add a block" }).tap();
  await expect(page.getByRole("listbox", { name: "Insert a block" })).toBeVisible();
  await page.keyboard.type("quote");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Said");
  await expect.poll(() => stored(page, id), SAVED).toEqual([["Blockquote", "Said"]]);
});
