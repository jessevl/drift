/**
 * @file office-editor.spec.ts
 * @description End-to-end test of the document editor, which runs in the browser: a blank Word document opens from Quick Look's Edit in its own view (the stage, under Drift's bar and tool row), takes typing, saves with Ctrl+S into one version labelled "Edited in the document editor", finds the typed text in Drift's find card, opens Drift's right-click menu, and leaving by the breadcrumb releases it; a presentation lists its slides in the section pane, whose + adds one, and a long deck's list scrolls there (wheel and Up/Down); a spreadsheet's All sheets lists its sheets and its + adds one; opened by its address, an editor's breadcrumb still names its folder; an OpenDocument file shows its preview with no Edit; Settings → Integrations describes the editor with no server, choice or connection test.
 */
import { expect, test } from "@playwright/test";
import { createFolder, openFolder, removeFolder, session, showInQuickLook } from "./file-types-helpers";
import { TIMEOUTS, openSignedIn } from "./test-config";

let folder: Awaited<ReturnType<typeof createFolder>>;
const folderName = `Office editor ${Date.now()}`;

test.beforeAll(async ({ browser }) => {
  folder = await createFolder(browser, folderName, ["letter.odt"]);
});

test.afterAll(async ({ browser }) => {
  await removeFolder(browser, folder.id);
});

test("a Word document opens in the editor, takes typing and saves into one labelled version", async ({ page }) => {
  await openFolder(page, folder.id, "letter.odt");
  const { token, workspace } = await session(page);
  const made = await page.request.post("/api/items/office/new", { headers: { Authorization: token }, data: { workspace, parent: folder.id, kind: "docx", name: "Plan" } });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = (await made.json()) as { id: string };

  await openFolder(page, folder.id, "Plan.docx");
  await showInQuickLook(page, "Plan.docx");
  await page.getByRole("button", { name: "Open in editor" }).click();
  await expect(page).toHaveURL(new RegExp(`/i/${id}$`));
  const editor = page.getByTestId("builtin-office");
  await expect(editor).toHaveAttribute("data-kind", "docx");
  await expect(editor).toHaveAttribute("data-save", "saved", { timeout: 30_000 });
  await expect(page.getByRole("toolbar", { name: "Formatting" })).toBeVisible();

  // Type into the page: the editor marks the document changed, Ctrl+S saves it.
  const surface = editor.locator("canvas[data-page-index='0']");
  await expect(surface).toBeVisible({ timeout: 30_000 });
  await surface.click();
  await page.keyboard.type("Written in the built-in editor");
  await expect(editor).toHaveAttribute("data-save", "dirty");
  await page.keyboard.press("Control+s");
  await expect(editor).toHaveAttribute("data-save", "saved", { timeout: 20_000 });
  await expect(page.getByTestId("save-indicator")).toHaveText("Saved");

  // Drift's find card answers Ctrl+F and counts the matches; the text's right-click menu is Drift's.
  await page.keyboard.press("Control+f");
  const find = page.getByTestId("docx-find");
  await find.getByRole("textbox", { name: "Find" }).fill("built-in");
  await expect(find).toContainText("1 of 1");
  await find.getByRole("button", { name: "Close" }).click();
  await expect(find).toBeHidden();
  await surface.click({ button: "right" });
  const textMenu = page.getByRole("menu", { name: "Text actions" });
  await expect(textMenu.getByRole("menuitem", { name: /Select all/ })).toBeVisible();
  await page.keyboard.press("Escape");

  const listed = await page.request.get(`/api/items/${id}/versions`, { headers: { Authorization: token } });
  const versions = ((await listed.json()) as { versions: { label: string; current: boolean }[] }).versions;
  expect(versions).toHaveLength(2);
  expect(versions[0]).toMatchObject({ label: "Edited in the document editor", current: true });

  // Leaving by the breadcrumb's folder releases the file: nobody is listed as editing it any more.
  await page.getByRole("link", { name: folderName }).first().click();
  await expect(editor).toBeHidden();
  await expect
    .poll(async () => {
      const res = await page.request.get(`/api/office/editing?workspace=${workspace}`, { headers: { Authorization: token } });
      return Object.keys(((await res.json()) as { items: Record<string, unknown> }).items).includes(id);
    })
    .toBe(false);
});

/** Makes a blank office file in the test folder and opens it in the editor. */
async function openNew(page: import("@playwright/test").Page, kind: "pptx" | "xlsx", name: string) {
  await openFolder(page, folder.id, "letter.odt");
  const { token, workspace } = await session(page);
  const made = await page.request.post("/api/items/office/new", { headers: { Authorization: token }, data: { workspace, parent: folder.id, kind, name } });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = (await made.json()) as { id: string };
  await page.goto(`/i/${id}`);
  const editor = page.getByTestId("builtin-office");
  await expect(editor).toHaveAttribute("data-kind", kind);
  await expect(editor).toHaveAttribute("data-save", "saved", { timeout: 30_000 });
  // Opened by its address on a fresh load: the breadcrumb still names the folder (the way back).
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(folderName);
  return editor;
}

test("a presentation lists its slides in the section pane, whose + adds a slide", async ({ page }) => {
  await openNew(page, "pptx", "Deck");
  const slides = page.getByTestId("pptx-slide-list").locator("button[data-slide]");
  await expect(slides).toHaveCount(1, { timeout: 30_000 });
  await expect(slides.first()).toHaveAttribute("aria-current", "page");
  await expect(page.locator('aside[aria-label="Slides"]')).toBeHidden();
  await page.getByRole("button", { name: "New slide", exact: true }).first().click();
  await expect(slides).toHaveCount(2);
  await expect(slides.nth(1)).toHaveAttribute("aria-current", "page");
});

test("a long deck's slide list scrolls in the section pane and follows the current slide", async ({ page }) => {
  await openNew(page, "pptx", "Long deck");
  const list = page.getByTestId("pptx-slide-list");
  const slides = list.locator("button[data-slide]");
  await expect(slides).toHaveCount(1, { timeout: 30_000 });
  const add = page.getByRole("button", { name: "New slide", exact: true }).first();
  for (let count = 2; count <= 16; count += 1) {
    await add.click();
    await expect(slides).toHaveCount(count);
  }
  // The pane bounds the list, so it scrolls.
  expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight), "the list is taller than the pane, so it must scroll").toBe(true);
  await slides.first().click();
  await expect(slides.first()).toHaveAttribute("aria-current", "page");
  const box = await list.boundingBox();
  await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2);
  await page.mouse.wheel(0, 500);
  await expect.poll(() => list.evaluate((element) => element.scrollTop), { message: "a wheel over the list scrolls it" }).toBeGreaterThan(0);
  // Up and Down open the next slide and keep it in view.
  await slides.first().focus();
  for (let step = 1; step < 16; step += 1) await page.keyboard.press("ArrowDown");
  await expect(slides.last()).toHaveAttribute("aria-current", "page");
  await expect(slides.last()).toBeInViewport();
  for (let step = 1; step < 16; step += 1) await page.keyboard.press("ArrowUp");
  await expect(slides.first()).toHaveAttribute("aria-current", "page");
  await expect(slides.first()).toBeInViewport();
});

test("a spreadsheet's All sheets lists its sheets and adds one", async ({ page }) => {
  await openNew(page, "xlsx", "Sums");
  await page.getByTestId("xlsx-all-sheets").click();
  const menu = page.getByRole("menu", { name: "All sheets" });
  await expect(menu.getByRole("menuitemradio")).toHaveCount(1);
  await menu.getByRole("menuitem", { name: "Add sheet" }).click();
  await expect(page.getByTestId("xlsx-sheet-tabs").getByRole("tab")).toHaveCount(2);
});

test("an OpenDocument file shows its preview and offers no Edit", async ({ page }) => {
  await openFolder(page, folder.id, "letter.odt");
  const body = await showInQuickLook(page, "letter.odt");
  await expect(body.getByTestId("file-frame")).toBeVisible();
  await expect(body).not.toContainText("isn’t available");
  await expect(page.getByRole("button", { name: "Open in editor" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
});

test("Settings, Integrations describes the built-in editor with nothing to choose or connect", async ({ page }) => {
  await openSignedIn(page, "/settings/integrations");
  const section = page.getByRole("region", { name: "Document editor" });
  await expect(section).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(section).toContainText(".docx, .xlsx, .pptx");
  // The section says nothing of a server to run (the settings pane's "Connections and server" group heading is not the section's).
  await expect(section.getByText(/server|ONLYOFFICE|Euro-Office/i)).toHaveCount(0);
  await expect(page.getByText(/ONLYOFFICE|Euro-Office/i)).toHaveCount(0);
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /test connection/i })).toHaveCount(0);
});
