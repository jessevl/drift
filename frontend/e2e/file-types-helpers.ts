/**
 * @file file-types-helpers.ts
 * @description Shared set-up of the file type specs: uploads fixtures (from e2e/fixtures/preview/ or built in memory) into a throwaway folder of the demo workspace, waits for the thumbnails the test needs, and offers the row, Quick Look and side panel locators.
 * Used by: file-types.spec.ts.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Browser, type Locator, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { DEMO_STATE } from "./ports";

const FIXTURES = path.join(import.meta.dirname, "fixtures", "preview");

const MIMES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  txt: "text/plain",
  json: "application/json",
  md: "text/markdown",
  csv: "text/csv",
  rs: "text/plain",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  zip: "application/zip",
  epub: "application/epub+zip",
  stl: "model/stl",
  "3mf": "application/vnd.ms-package.3dmanufacturing-3dmodel+xml",
  mp3: "audio/mpeg",
  flac: "audio/flac",
  mp4: "video/mp4",
  webm: "video/webm",
  wav: "audio/wav",
  mov: "video/quicktime",
  heic: "image/heic",
};

/** A file to upload: read from the fixtures folder, or given as bytes. */
export type FixtureFile = string | { name: string; buffer: Buffer };

export interface Session {
  token: string;
  workspace: string;
}

export async function session(page: Page): Promise<Session> {
  return page.evaluate(() => {
    const auth = JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as { token?: string };
    const space = JSON.parse(localStorage.getItem("drift-workspace") ?? "{}") as { state?: { currentWorkspaceId?: string } };
    return { token: auth.token ?? "", workspace: space.state?.currentWorkspaceId ?? "" };
  });
}

export interface Folder {
  id: string;
  ids: Record<string, string>;
}

/** Creates a folder and uploads the files into it; resolves with the folder and the id of each file by name. */
export async function createFolder(browser: Browser, name: string, files: FixtureFile[]): Promise<Folder> {
  const context = await browser.newContext({ storageState: DEMO_STATE });
  const page = await context.newPage();
  await openSignedIn(page, "/drive");
  const { token, workspace } = await session(page);
  const made = await page.request.post("/api/collections/items/records", {
    headers: { Authorization: token },
    data: { workspace, parent: "", name, type: "folder" },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const id = ((await made.json()) as { id: string }).id;
  const multipart: Record<string, string | { name: string; mimeType: string; buffer: Buffer }> = { workspace, parent: id, conflict: "suffix" };
  const names: string[] = [];
  files.forEach((file, index) => {
    const fileName = typeof file === "string" ? file : file.name;
    names.push(fileName);
    multipart[`file${index}`] = {
      name: fileName,
      mimeType: MIMES[fileName.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream",
      buffer: typeof file === "string" ? readFileSync(path.join(FIXTURES, file)) : file.buffer,
    };
  });
  const uploaded = await page.request.post("/api/uploads/batch", { headers: { Authorization: token }, multipart });
  expect(uploaded.ok(), await uploaded.text()).toBe(true);
  const listed = await page.request.get("/api/collections/items/records", {
    headers: { Authorization: token },
    params: { filter: `parent = '${id}'`, perPage: 200, fields: "id,name" },
  });
  const ids: Record<string, string> = {};
  for (const row of ((await listed.json()) as { items: { id: string; name: string }[] }).items) ids[row.name] = row.id;
  expect(Object.keys(ids).sort()).toEqual([...names].sort());
  await context.close();
  return { id, ids };
}

/** Polls until the item's `meta` holds a value under `key` (written by the extract job), and returns it. */
export async function waitForMeta(browser: Browser, itemId: string, key: string): Promise<unknown> {
  const context = await browser.newContext({ storageState: DEMO_STATE });
  const page = await context.newPage();
  await openSignedIn(page, "/drive");
  const { token } = await session(page);
  let found: unknown;
  await expect
    .poll(
      async () => {
        const record = await page.request.get(`/api/collections/items/records/${itemId}`, { headers: { Authorization: token } });
        const meta = ((await record.json()) as { meta: Record<string, unknown> | null }).meta;
        found = meta?.[key];
        return found !== undefined;
      },
      // A browser-made thumbnail (STL, 3MF) is rendered and uploaded by the page after the viewer draws: 60 s covers a loaded machine.
      { timeout: 60_000 },
    )
    .toBe(true);
  await context.close();
  return found;
}

/** The item's `thumbs` field as it is now (an empty object while there is none). */
export async function thumbsOf(browser: Browser, itemId: string): Promise<Record<string, string>> {
  const context = await browser.newContext({ storageState: DEMO_STATE });
  const page = await context.newPage();
  await openSignedIn(page, "/drive");
  const { token } = await session(page);
  const record = await page.request.get(`/api/collections/items/records/${itemId}`, { headers: { Authorization: token } });
  const thumbs = ((await record.json()) as { thumbs: Record<string, string> | null }).thumbs;
  await context.close();
  return thumbs ?? {};
}

/** The item's `thumbs` field (variant names to hashes), polled until a variant exists. */
export async function waitForThumbs(browser: Browser, itemId: string, variant = "m"): Promise<void> {
  const context = await browser.newContext({ storageState: DEMO_STATE });
  const page = await context.newPage();
  await openSignedIn(page, "/drive");
  const { token } = await session(page);
  await expect
    .poll(
      async () => {
        const record = await page.request.get(`/api/collections/items/records/${itemId}`, { headers: { Authorization: token } });
        const thumbs = ((await record.json()) as { thumbs: Record<string, string> | null }).thumbs;
        return Boolean(thumbs?.[variant]);
      },
      // A browser-made thumbnail (STL, 3MF) is rendered and uploaded by the page after the viewer draws: 60 s covers a loaded machine.
      { timeout: 60_000 },
    )
    .toBe(true);
  await context.close();
}

export async function removeFolder(browser: Browser, id: string): Promise<void> {
  const context = await browser.newContext({ storageState: DEMO_STATE });
  const page = await context.newPage();
  await openSignedIn(page, "/drive");
  const { token } = await session(page);
  await page.request.delete(`/api/items/${id}`, { headers: { Authorization: token } });
  await page.request.delete(`/api/trash/${id}`, { headers: { Authorization: token } });
  await context.close();
}

export const row = (page: Page, name: string): Locator => page.getByRole("row", { name: new RegExp(`Select ${name.replace(/\./g, "\\.")}`) });
export const quickLook = (page: Page): Locator => page.getByRole("dialog", { name: /^Quick Look/ });

export async function openFolder(page: Page, folderId: string, waitFor: string): Promise<void> {
  await openSignedIn(page, `/drive/f/${folderId}`);
  await expect(row(page, waitFor)).toBeVisible({ timeout: TIMEOUTS.navigation });
}

/** Shows a file in the side panel and returns the panel. */
export async function showInPanel(page: Page, name: string): Promise<Locator> {
  await row(page, name).click();
  const panel = page.getByTestId("side-panel");
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "Show side panel" }).click();
  return panel;
}

/** Opens a file in Quick Look and returns its body. */
export async function showInQuickLook(page: Page, name: string): Promise<Locator> {
  // Space previews any file; a double click opens Word, Excel and PowerPoint files in the editor instead.
  await row(page, name).click();
  await page.keyboard.press("Space");
  const dialog = quickLook(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("quicklook-title")).toContainText(name);
  return dialog.getByTestId("quicklook-body");
}

/** The dialogs (alert, confirm) the page opened: a probe that ran would leave one here. */
export function watchDialogs(page: Page): string[] {
  const seen: string[] = [];
  page.on("dialog", (dialog) => {
    seen.push(dialog.message());
    void dialog.dismiss();
  });
  return seen;
}
