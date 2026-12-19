/**
 * @file page-live-sync.spec.ts
 * @description Two browsers on the same page: typing in one shows up in the other within seconds, in both directions, and edits in different blocks made at the same time both survive.
 *
 * Guards the live path of an open page (editor save, realtime event, remote apply). Two windows of one browser profile share one IndexedDB, so the window that saves also stores the change for the other: the other must still show it.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { DEMO_STATE } from "./ports";
import { cleanUp, createItem, uniqueToken } from "./page-helpers";

test.describe.configure({ mode: "serial" });
test.setTimeout(90_000);

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

/** The whole editor: every block has a Slate editor of its own, so the surface is what holds all the text. */
const editorOf = (page: Page) => page.getByTestId("page-editor-surface");
// Realtime delivery to another window while the other specs keep every core busy can take well over the 10 s a quiet machine needs.
const LIVE = { timeout: 30_000 };

async function secondOnPage(
  browser: Browser,
  baseURL: string | undefined,
  id: string,
): Promise<Page> {
  const context = await browser.newContext({
    storageState: DEMO_STATE,
    baseURL,
  });
  const other = await context.newPage();
  await other.goto(`/i/${id}`);
  await expect(other.getByTestId("page-editor-surface")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  return other;
}

const block = (id: string, order: number, text: string) => ({
  id,
  type: "Paragraph",
  meta: { order, depth: 0 },
  value: [
    {
      id: `${id}-e`,
      type: "paragraph",
      children: [{ text }],
      props: { nodeType: "block" },
    },
  ],
});

/** A page with two paragraphs (made through the API, so the test does not depend on how fast Enter moves the caret). */
async function openTwoBlockPage(page: Page, name: string): Promise<string> {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, {
    type: "page",
    name: `${name}.dpage`,
    doc: { "b-1": block("b-1", 0, "first"), "b-2": block("b-2", 1, "second") },
  });
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  return id;
}

/** Puts the caret at the end of a block by clicking the right edge of its text (the End key only scrolls on macOS). */
async function caretAtEnd(page: Page, blockText: string): Promise<void> {
  const text = editorOf(page).getByText(blockText, { exact: true });
  const box = await text.boundingBox();
  if (!box) throw new Error(`No block shows "${blockText}"`);
  await text.click({ position: { x: box.width - 1, y: box.height / 2 } });
}

async function typeAtEnd(
  page: Page,
  blockText: string,
  text: string,
): Promise<void> {
  await caretAtEnd(page, blockText);
  await page.keyboard.type(text);
}

test("typing in one browser shows in the other, both ways", async ({
  page,
  browser,
  baseURL,
}) => {
  const id = await openTwoBlockPage(page, `Live ${token}`);
  const other = await secondOnPage(browser, baseURL, id);

  await typeAtEnd(page, "first", " from A");
  await expect(editorOf(other)).toContainText("first from A", LIVE);

  await typeAtEnd(other, "second", " from B");
  await expect(editorOf(page)).toContainText("second from B", LIVE);

  // The person who typed last keeps typing where the caret is.
  await page.keyboard.type(" again");
  await expect(editorOf(other)).toContainText("first from A again", LIVE);
  await other.context().close();
});

test("edits made at the same time in different blocks both survive on both sides", async ({
  page,
  browser,
  baseURL,
}) => {
  const id = await openTwoBlockPage(page, `Live ${token}`);
  const other = await secondOnPage(browser, baseURL, id);

  await caretAtEnd(page, "first");
  await caretAtEnd(other, "second");
  await Promise.all([page.keyboard.type(" one"), other.keyboard.type(" two")]);
  for (const view of [page, other]) {
    await expect(editorOf(view)).toContainText("first one", LIVE);
    await expect(editorOf(view)).toContainText("second two", LIVE);
  }
  await other.context().close();
});

test("two windows of one browser profile stay in step, although they share one local database", async ({
  page,
  context,
}) => {
  const id = await openTwoBlockPage(page, `Live ${token}`);
  const other = await context.newPage();
  await other.goto(`/i/${id}`);
  await expect(other.getByTestId("page-editor-surface")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  // The window that saves also stores the change in the shared database, so the other window finds nothing new there.
  await typeAtEnd(page, "first", " from A");
  await expect(editorOf(other)).toContainText("first from A", LIVE);
  await typeAtEnd(other, "second", " from B");
  await expect(editorOf(page)).toContainText("second from B", LIVE);
});
