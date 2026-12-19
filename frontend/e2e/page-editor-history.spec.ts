/**
 * @file page-editor-history.spec.ts
 * @description Page history (the server snapshots after 2 s idle, DRIFT_DOC_SNAPSHOT_IDLE): a version
 * previewed is drawn read-only by page-editor (no handles, no trailing space, no placeholder, no callout picker or code language
 * field, no column handle, typing changes nothing) with the changed block marked, at desktop and phone sizes; a version restored
 * from another device replaces the open page's text, and typing goes on on top of it. (A second
 * device of the same person stands in for a second person, whose account a server with registration closed refuses.)
 */
import { expect, test, type Page } from "@playwright/test";
import { DEMO_STATE } from "./ports";
import { cleanUp, createItem, docOf, session, uniqueToken } from "./page-helpers";
import { TIMEOUTS, openSignedIn } from "./test-config";

test.describe.configure({ mode: "serial" });
test.setTimeout(90_000);

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

const element = (type: string) => ({ Paragraph: "paragraph", Callout: "callout", Code: "code", TodoList: "todo-list" })[type] ?? "paragraph";
const block = (id: string, type: string, order: number, text: string, props: Record<string, unknown> = {}) => ({ id, type, meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: element(type), children: [{ text }], props: { nodeType: "block", ...props } }] });

/** A page with a callout, a code block, a to-do and two paragraphs side by side in columns. */
function richDoc(): Record<string, unknown> {
  return {
    a: block("a", "Paragraph", 0, "First paragraph"),
    c: block("c", "Callout", 1, "A note", { theme: "info" }),
    k: block("k", "Code", 2, "let x = 1", { language: "ts" }),
    t: block("t", "TodoList", 3, "A task", { checked: false }),
    l: block("l", "Paragraph", 4, "Left column"),
    r: block("r", "Paragraph", 5, "Right column"),
    __rowLayout: { blocks: { l: { groupId: "g", columnIndex: 0, orderInColumn: 0 }, r: { groupId: "g", columnIndex: 1, orderInColumn: 0 } }, groups: { g: { columnCount: 2, columnWidths: [0.5, 0.5] } } },
  };
}

async function versionsOf(page: Page, id: string): Promise<Array<{ id: string }>> {
  const { token: auth } = await session(page);
  const response = await page.request.get(`/api/items/${id}/versions`, { headers: { Authorization: auth } });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { versions: Array<{ id: string }> }).versions;
}

/** Types at the end of the block with this id. */
async function typeAtEnd(page: Page, id: string, text: string): Promise<void> {
  await page.locator(`[data-testid="page-editor-surface"] [data-yoopta-block-id="${id}"]`).click();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}

/** A page with an older version: the rich page, then " edited" typed into its first paragraph once the first version exists. */
async function pageWithHistory(page: Page): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `History ${token}.dpage`, doc: richDoc() });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await typeAtEnd(page, "a", " typed");
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain("First paragraph typed");
  await expect.poll(async () => (await versionsOf(page, id)).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  await typeAtEnd(page, "a", " again");
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain("First paragraph typed again");
  await expect.poll(async () => (await versionsOf(page, id)).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(3);
  return id;
}

async function previewOldest(page: Page, phone: boolean): Promise<void> {
  if (phone) {
    // A phone reaches the versions through Details in the page's "..." menu in its header (the phone bar is up while the caret is in the page).
    await page.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: "More", exact: true }).first().click();
    await page.getByRole("menuitem", { name: "Details" }).click();
    await page.getByRole("button", { name: /^All versions/ }).click();
  } else {
    const show = page.getByRole("button", { name: "Show side panel" });
    if (await show.count()) await show.first().click();
    await page.getByRole("button", { name: /^All versions/ }).click();
  }
  await page.getByRole("button", { name: /^Preview the version from/ }).last().click();
  await expect(page.getByTestId("snapshot-overlay")).toBeVisible({ timeout: TIMEOUTS.navigation });
  // The phone's Info sheet stays over the preview until it is closed.
  if (phone) await page.getByRole("dialog", { name: "Info" }).getByRole("button", { name: "Close" }).click();
}

/** Previews the oldest version and checks it is drawn read-only, with no editing chrome, and the page is back after it. */
async function checkPreview(page: Page, phone: boolean): Promise<void> {
  const id = await pageWithHistory(page);
  await previewOldest(page, phone);
  const view = page.getByTestId("snapshot-view");
  const editor = view.locator('[data-testid="page-editor-surface"] [data-testid="page-editor"]');
  await expect(editor).toHaveAttribute("contenteditable", "false");
  await expect(view).toContainText("First paragraph");
  await expect(view).not.toContainText("typed again");
  // The block that changed since is marked; the others are not.
  await expect(view.locator('[data-yoopta-block-id="a"]')).toHaveAttribute("data-version-mark", "changed", { timeout: TIMEOUTS.navigation });
  await expect(view.locator('[data-yoopta-block-id="c"]')).not.toHaveAttribute("data-version-mark", /.*/);
  // No editing chrome: no trailing space, no placeholder, no handles, no callout picker or language field, no column handle, no phone bar.
  await expect(view.getByTestId("page-editor-trailing-space")).toHaveCount(0);
  await expect(view.locator("[data-placeholder]")).toHaveCount(0);
  if (phone) await view.locator('[data-yoopta-block-id="a"]').tap();
  else await view.locator('[data-yoopta-block-id="a"]').hover();
  await expect(page.getByTestId("block-handles")).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: "Formatting" })).toHaveCount(0);
  await expect(view.getByLabel("Callout theme")).toHaveCount(0);
  await expect(view.getByLabel("Code language")).toHaveCount(0);
  await expect(view.locator('[data-yoopta-block-id="k"]')).toContainText("ts");
  await expect(view.locator("[data-column-resize-handle]")).toHaveCount(0);
  await expect(view.locator('[data-column-index="1"]')).toContainText("Right column");
  // Typing in it changes nothing.
  const before: unknown = JSON.parse(await docOf(page, id));
  await view.locator('[data-yoopta-block-id="a"]').click();
  await page.keyboard.type("Z");
  await page.waitForTimeout(1500);
  expect(JSON.parse(await docOf(page, id))).toEqual(before);
  await expect(view).not.toContainText("Z");

  await page.getByTestId("snapshot-overlay").getByRole("button", { name: "Back to current" }).click();
  await expect(page.locator('[data-testid="page-editor-surface"] [data-testid="page-editor"]')).toHaveAttribute("contenteditable", "true");
  await expect(page.getByTestId("page-editor-surface")).toContainText("First paragraph typed again");
}

test("a version previewed is drawn read-only by a page, with no editing chrome", async ({ page }) => {
  await checkPreview(page, false);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("a version previewed is drawn read-only by a page, with no editing chrome", async ({ page }) => {
    await checkPreview(page, true);
  });
});

test("a version restored from another device replaces the open page's text, and typing goes on on top of it", async ({ page, browser, baseURL }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Restore ${token}.dpage`, doc: { a: block("a", "Paragraph", 0, "Original text") } });
  await page.goto(`/i/${id}`);
  await expect(page.locator('[data-testid="page-editor-surface"]')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await typeAtEnd(page, "a", "!");
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain("Original text!");
  await expect.poll(async () => (await versionsOf(page, id)).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  const old = (await versionsOf(page, id)).find((version) => version.id !== "current");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Later text");
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain("Later text");

  const context = await browser.newContext({ storageState: DEMO_STATE, baseURL });
  try {
    const other = await context.newPage();
    await other.goto(`/i/${id}`);
    const surface = other.locator('[data-testid="page-editor-surface"]');
    await expect(surface).toContainText("Later text", { timeout: 20_000 });

    const { token: auth } = await session(page);
    const restore = await page.request.post(`/api/items/${id}/versions/${old?.id}/restore`, { headers: { Authorization: auth } });
    expect(restore.ok(), await restore.text()).toBe(true);
    await expect(surface).not.toContainText("Later text", { timeout: 30_000 });
    await expect(surface).toContainText("Original text");

    await other.locator('[data-yoopta-block-id="a"]').click();
    await other.keyboard.press("End");
    await other.keyboard.type(" and more");
    await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain("and more");
    expect(await docOf(page, id)).not.toContain("Later text");
  } finally {
    await context.close();
  }
});
