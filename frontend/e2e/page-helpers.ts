/**
 * @file page-helpers.ts
 * @description Shared setup for the page specs: make pages through the record API, open them in the app, read their stored document, and remove everything a test made. Each test names its items with a token of its own, so specs running side by side in the shared demo workspace never touch each other's items.
 */
import { expect, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";

/**
 * The signed-in user's token and workspace, read from the page. A page in the middle of a navigation has no execution
 * context to read from ("Execution context was destroyed"), and a cleanup hook must not take that for "nothing
 * to clean" and leave its items behind for the snapshot specs to show. So it waits for the new document and reads again.
 */
export async function session(
  page: Page,
): Promise<{ token: string; workspace: string }> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await page.evaluate(() => {
        const auth = JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as {
          token?: string;
        };
        const space = JSON.parse(
          localStorage.getItem("drift-workspace") ?? "{}",
        ) as { state?: { currentWorkspaceId?: string } };
        return {
          token: auth.token ?? "",
          workspace: space.state?.currentWorkspaceId ?? "",
        };
      });
    } catch (error) {
      if (attempt >= 20 || page.isClosed()) throw error;
      await page.waitForLoadState("domcontentloaded").catch(() => undefined);
    }
  }
}

/** A token that makes this test's item names unique. */
export function uniqueToken(): string {
  return `t${Math.random().toString(36).slice(2, 9)}`;
}

export async function createItem(
  page: Page,
  data: Record<string, unknown>,
): Promise<string> {
  const { token, workspace } = await session(page);
  const response = await page.request.post("/api/collections/items/records", {
    headers: { Authorization: token },
    data: { workspace, parent: "", ...data },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { id: string }).id;
}

export async function recordOf(
  page: Page,
  id: string,
  fields: string,
): Promise<Record<string, unknown>> {
  const { token } = await session(page);
  const response = await page.request.get(
    `/api/collections/items/records/${id}`,
    { headers: { Authorization: token }, params: { fields } },
  );
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as Record<string, unknown>;
}

/** The page's stored document as text. */
export async function docOf(page: Page, id: string): Promise<string> {
  return JSON.stringify((await recordOf(page, id, "doc")).doc);
}

/** Opens the app signed in, makes a page named for this test and opens its view. */
export async function openPage(page: Page, name: string): Promise<string> {
  await openSignedIn(page, "/drive");
  await expect(page.getByRole("main")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  const id = await createItem(page, { type: "page", name: `${name}.dpage` });
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  return id;
}

/** Trashes and purges everything whose name has the token, at the root and inside the system folders. */
export async function cleanUp(page: Page, token: string): Promise<void> {
  const { token: auth } = await session(page);
  const headers = { Authorization: auth };
  const list = async (filter: string) => {
    const response = await page.request.get("/api/collections/items/records", {
      headers,
      params: { filter, fields: "id", perPage: 100 },
    });
    return ((await response.json()) as { items: Array<{ id: string }> }).items;
  };
  for (const item of await list(`name ~ '${token}' && deleted = ''`))
    await page.request.delete(`/api/items/${item.id}`, { headers });
  for (const item of await list(
    `name ~ '${token}' && deleted != '' && deletedRoot = id`,
  ))
    await page.request.delete(`/api/trash/${item.id}`, { headers });
}

/**
 * Each block of the page: the editor is one text box for the whole page and marks every block's element with `data-yoopta-block-id`. Use it to count, click or read blocks.
 */
export const PAGE_BLOCKS = '[data-testid="page-editor-surface"] [data-yoopta-block-id]';

/** The text element of the block `id` (its first Slate element: the paragraph or heading itself). */
export const blockTextOf = (id: string) => `[data-testid="page-editor-surface"] [data-yoopta-block-id="${id}"] [data-slate-node="element"]`;

/**
 * The first block's text element: where a spec clicks to put the caret in a page (`[data-slate-editor="true"]` is the whole page, whose
 * middle can be anywhere).
 */
export const firstBlockText = (page: Page) => page.locator(`${PAGE_BLOCKS} [data-slate-node="element"]`).first();

/** The page's pictures. */
export const PAGE_IMAGE = '[data-testid="page-editor-surface"] [data-block-type="Image"]';

/** A paste of `files` into the element holding the caret, as a clipboard event. */
export async function pasteFiles(page: Page, files: Array<{ name: string; type: string; base64: string }>): Promise<void> {
  await page.evaluate((list) => {
    const data = new DataTransfer();
    for (const file of list) data.items.add(new File([Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))], file.name, { type: file.type }));
    document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, files);
}

/**
 * Waits until the selection (the caret) is inside a block of the page editor. The DOM focus can be on the page before
 * that, and a key typed then ("/", Enter) is lost, so typing right after a click needs this, not a sleep.
 */
export async function expectCaretInBlock(page: Page): Promise<void> {
  await page.waitForFunction(
    () => (window.getSelection()?.anchorNode?.parentElement ?? null)?.closest("[data-yoopta-block]") != null,
    undefined,
    { timeout: TIMEOUTS.navigation },
  );
}

/**
 * The id of the block holding the caret (the selection's anchor), or null when the focus is not in a page's text.
 * The editor keeps the focus on the page, so the selection is what tells the block.
 */
export function caretBlockId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    if (!(document.activeElement instanceof HTMLElement) || !document.activeElement.isContentEditable) return null;
    const anchor = window.getSelection()?.anchorNode ?? null;
    const element = anchor instanceof Element ? anchor : (anchor?.parentElement ?? null);
    return element?.closest("[data-yoopta-block-id]")?.getAttribute("data-yoopta-block-id") ?? null;
  });
}

/** Waits until the focus is in a page's text with the caret in a block (see caretBlockId). */
export async function waitForCaretInBlock(page: Page, timeout: number = TIMEOUTS.navigation): Promise<void> {
  await page.waitForFunction(
    () => {
      if (!(document.activeElement instanceof HTMLElement) || !document.activeElement.isContentEditable) return false;
      const anchor = window.getSelection()?.anchorNode ?? null;
      const element = anchor instanceof Element ? anchor : (anchor?.parentElement ?? null);
      return element?.closest("[data-yoopta-block-id]") != null;
    },
    undefined,
    { timeout },
  );
}

/**
 * A long page as a block map: `sections` headings (`Section <n>`), each followed by two paragraphs of 25 words, with block ids
 * `b0`, `b1`... in order (about 3,100 words for 62 sections).
 */
export function essayDoc(sections: number): Record<string, { id: string; type: string; meta: { order: number; depth: number }; value: Array<{ id: string; type: string; children: Array<{ text: string }>; props: { nodeType: string } }> }> {
  const doc: ReturnType<typeof essayDoc> = {};
  let order = 0;
  const add = (type: string, element: string, text: string) => {
    const id = `b${order}`;
    doc[id] = { id, type, meta: { order, depth: 0 }, value: [{ id: `e${order}`, type: element, children: [{ text }], props: { nodeType: "block" } }] };
    order++;
  };
  const words = "the quiet harbour keeps small boats and slow mornings while gulls argue over crusts and the tide forgets nothing at all".split(" ");
  for (let s = 0; s < sections; s++) {
    add("HeadingTwo", "heading-two", `Section ${s}`);
    for (let p = 0; p < 2; p++) add("Paragraph", "paragraph", Array.from({ length: 25 }, (_, i) => words[(i + s + p) % words.length]).join(" "));
  }
  return doc;
}
