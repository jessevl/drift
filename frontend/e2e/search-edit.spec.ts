/**
 * @file search-edit.spec.ts
 * @description End-to-end tests of search, the text editor and activity against the real backend: search by name and by content with highlighted snippets (in the palette: scopes, filter chips, scoped to a folder), the text editor (a save adds version 2, a concurrent save shows the conflict choice), the workspace activity view, compress and extract, and rotating an image whose new version gets a rotated thumbnail.
 *
 * The test data goes into its own folders of the demo workspace and is removed at the end. It runs in the `previews` project (alone, after the snapshots), because the uploads change the storage meter the snapshots show.
 */
import { deflateSync } from "node:zlib";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { DEMO_STATE } from "./ports";

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1440, height: 900 } });

const FIXTURES = path.join(import.meta.dirname, "fixtures", "preview");

interface Session {
  token: string;
  workspace: string;
}

async function session(page: Page): Promise<Session> {
  return page.evaluate(() => {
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
}

/** A plain RGB PNG of w × h pixels (not square, so a rotation can be told apart). */
function png(w: number, h: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buf) c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      rows.set([x * 4, y * 8, 120], y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

let token = "";
let workspace = "";
let inside = ""; // the scoped folder
let outside = "";
const ids: Record<string, string> = {};

const auth = () => ({ Authorization: token });

async function createFolder(page: Page, name: string): Promise<string> {
  const made = await page.request.post("/api/collections/items/records", {
    headers: auth(),
    data: { workspace, parent: "", name, type: "folder" },
  });
  expect(made.ok(), await made.text()).toBe(true);
  return ((await made.json()) as { id: string }).id;
}

async function upload(
  page: Page,
  parent: string,
  name: string,
  buffer: Buffer,
  mimeType: string,
  conflict = "suffix",
): Promise<string> {
  const response = await page.request.post("/api/uploads/batch", {
    headers: auth(),
    multipart: {
      workspace,
      parent,
      conflict,
      file: { name, mimeType, buffer },
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const [result] = (
    (await response.json()) as {
      results: { item?: string; status: string; error?: string }[];
    }
  ).results;
  expect(result?.status, result?.error).not.toBe("error");
  return result?.item ?? "";
}

async function versionCount(page: Page, id: string): Promise<number> {
  const response = await page.request.get(`/api/items/${id}/versions`, {
    headers: auth(),
  });
  return ((await response.json()) as { versions: unknown[] }).versions.length;
}

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({
    storageState: DEMO_STATE,
  });
  const page = await context.newPage();
  await openSignedIn(page, "/drive");
  ({ token, workspace } = await session(page));
  inside = await createFolder(page, "Search inside");
  outside = await createFolder(page, "Search outside");
  ids.invoice = await upload(
    page,
    inside,
    "Invoice-2026.pdf",
    readFileSync(path.join(FIXTURES, "small.pdf")),
    "application/pdf",
  );
  await upload(
    page,
    outside,
    "Voice memo outside.txt",
    Buffer.from("outside"),
    "text/plain",
  );
  // A page whose text holds the word, created the way the editor stores it.
  const doc = {
    b: {
      type: "Paragraph",
      value: [
        {
          children: [
            { text: "Please send the voice invoice reminder before Friday." },
          ],
        },
      ],
      meta: { order: 0 },
    },
  };
  const made = await page.request.post("/api/collections/items/records", {
    headers: auth(),
    data: {
      workspace,
      parent: inside,
      name: "Quarterly review.dpage",
      type: "page",
      doc: JSON.stringify(doc),
    },
  });
  expect(made.ok(), await made.text()).toBe(true);
  await context.close();
});

test.afterAll(async ({ browser }) => {
  const context = await browser.newContext({
    storageState: DEMO_STATE,
  });
  const page = await context.newPage();
  await openSignedIn(page, "/drive");
  for (const id of [inside, outside]) {
    await page.request.delete(`/api/items/${id}`, { headers: auth() });
    await page.request.delete(`/api/trash/${id}`, { headers: auth() });
  }
  await context.close();
});

test('typing "voice" finds the file by name and the page by content, with highlighted snippets', async ({
  page,
}) => {
  await openSignedIn(page, "/drive");
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  await dialog.getByRole("combobox").fill("voice");
  const names = dialog.getByRole("group", { name: "Best match" });
  await expect(
    names.getByRole("option", { name: /Voice memo outside/ }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(names.locator("mark").first()).toHaveText(/voice/i);
  const content = dialog
    .getByRole("group", { name: "Inside pages and files" })
    .getByRole("option", { name: /Quarterly review/ });
  await expect(content).toBeVisible();
  await expect(
    content.getByTestId("snippet").locator("mark").first(),
  ).toHaveText(/voice/i);

  // Keyboard: the arrows move through the results; the preview follows the row.
  const first = dialog.getByRole("option").first();
  await expect(first).toHaveAttribute("aria-selected", "true");
  await dialog.getByRole("combobox").press("ArrowDown");
  await expect(dialog.getByRole("option").nth(1)).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(dialog.getByTestId("item-preview-pane")).not.toBeEmpty();

  // Tab moves to the next scope: Pages shows the page, not the file.
  await dialog.getByRole("combobox").press("Tab");
  await dialog.getByRole("tab", { name: /^Pages/ }).click();
  await expect(
    dialog.getByRole("option", { name: /Quarterly review/ }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("option", { name: /Voice memo outside/ }),
  ).toHaveCount(0);
});

test("the command palette shows server results after typing and a scope chip inside a folder", async ({
  page,
}) => {
  await openSignedIn(page, `/drive/f/${inside}`);
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  // The palette opens on the whole workspace; the folder is a chip to turn on.
  await expect(dialog.getByTestId("scope-chip")).toHaveCount(0);
  await dialog.getByTestId("scope-chip-off").click();
  await expect(dialog.getByTestId("scope-chip")).toHaveText(
    /Search in Search inside/,
  );
  await dialog.getByRole("combobox").fill("voice");
  await expect(
    dialog.getByRole("option", { name: /Invoice-2026\.pdf/ }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(
    dialog.getByRole("option", { name: /Voice memo outside/ }),
  ).toHaveCount(0);
  // Removing the chip searches everywhere.
  await dialog.getByRole("button", { name: "Search everywhere" }).click();
  await expect(
    dialog.getByRole("option", { name: /Voice memo outside/ }),
  ).toBeVisible({ timeout: 10_000 });
});

test('"pdf" becomes a filter chip that narrows the results, and Backspace takes it back', async ({
  page,
}) => {
  await openSignedIn(page, "/drive");
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  await dialog.getByRole("combobox").fill("pdf voice ");
  await expect(dialog.getByTestId("filter-chip")).toHaveText("PDF");
  await expect(
    dialog.getByRole("option", { name: /Invoice-2026\.pdf/ }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(
    dialog.getByRole("option", { name: /Voice memo outside/ }),
  ).toHaveCount(0);
  await dialog.getByRole("combobox").press("Shift+Enter");
  await expect(dialog).toBeVisible();
  // Backspace in an empty field takes the chip back.
  await dialog.getByRole("combobox").fill("");
  await dialog.getByRole("combobox").press("Backspace");
  await expect(dialog.getByTestId("filter-chip")).toHaveCount(0);
});

test("editing a Markdown file and saving adds version 2; a concurrent save shows the conflict choice", async ({
  page,
}) => {
  const id = await upload(
    page,
    inside,
    "notes.md",
    Buffer.from("# Notes\n"),
    "text/markdown",
  );
  await openSignedIn(page, `/i/${id}`);
  // Markdown renders first; the Edit toggle switches to the text editor.
  await page
    .getByRole("button", { name: "Edit", exact: true })
    .click({ timeout: TIMEOUTS.navigation });
  const editor = page.getByTestId("text-editor");
  await expect(editor).toBeVisible({ timeout: TIMEOUTS.navigation });
  await editor.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("first edit");
  await expect(page.getByTestId("editor-status")).toHaveText("Unsaved changes");
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("editor-status")).toHaveText(
    "All changes saved",
    { timeout: 10_000 },
  );
  await expect.poll(() => versionCount(page, id)).toBe(2);

  // Someone else saves while the editor is open.
  await editor.locator(".cm-content").click();
  await page.keyboard.type(" and more");
  await upload(
    page,
    inside,
    "notes.md",
    Buffer.from("# Notes\nsomeone else"),
    "text/markdown",
    "replace",
  );
  await expect.poll(() => versionCount(page, id)).toBe(3);
  await editor.getByRole("button", { name: "Save" }).click();
  const dialog = page.getByRole("dialog", { name: "This file changed" });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Save as copy" }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Overwrite" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => versionCount(page, id)).toBe(4);
  await expect(page.getByTestId("editor-status")).toHaveText(
    "All changes saved",
  );
});

test("the activity view lists what happened and filters by action", async ({
  page,
}) => {
  await openSignedIn(page, "/drive/activity");
  await expect(
    page.getByRole("heading", { name: "Activity", level: 1 }),
  ).toBeVisible();
  await expect(page.getByTestId("activity-row").first()).toBeVisible({
    timeout: 10_000,
  });
  await page.getByRole("button", { name: /^Action/ }).click();
  await page.getByRole("menu").getByText("New versions").click();
  await page.keyboard.press("Escape");
  const rows = page.getByTestId("activity-row");
  await expect(rows.first()).toContainText(/new version/i, { timeout: 10_000 });
  for (const text of await rows.allTextContents())
    expect(text).toMatch(/new version/i);
});

test("compress makes Archive.zip and extract unpacks it into a folder", async ({
  page,
}) => {
  const folder = await createFolder(page, "Zip source");
  await upload(
    page,
    folder,
    "one.txt",
    Buffer.from("first file"),
    "text/plain",
  );
  await upload(
    page,
    folder,
    "two.txt",
    Buffer.from("second file"),
    "text/plain",
  );
  await openSignedIn(page, "/drive");
  const sourceRow = page.getByRole("row", { name: /Select Zip source/ });
  await sourceRow.click({ button: "right" });
  await page.getByRole("menuitem", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Compress to zip" }).click();
  await expect(page.getByText(/Created Archive.*\.zip/).first()).toBeVisible({
    timeout: 20_000,
  });
  const archiveRow = page
    .getByRole("row", { name: /Select Archive.*\.zip/ })
    .first();
  await expect(archiveRow).toBeVisible();
  await archiveRow.click({ button: "right" });
  await page.getByRole("menuitem", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Extract here" }).click();
  await expect(page.getByText(/Extracted to/).first()).toBeVisible({
    timeout: 20_000,
  });
  const listed = await page.request.get("/api/collections/items/records", {
    headers: auth(),
    params: {
      filter: `workspace = '${workspace}' && parent = '' && type = 'folder' && name ~ 'Archive'`,
      fields: "id,name",
    },
  });
  const archiveFolders = (
    (await listed.json()) as { items: { id: string; name: string }[] }
  ).items;
  expect(archiveFolders.length).toBeGreaterThan(0);
  // Clean up: the source, the archives and the extracted folders.
  const everything = await page.request.get("/api/collections/items/records", {
    headers: auth(),
    params: {
      filter: `workspace = '${workspace}' && parent = '' && (name ~ 'Archive' || name = 'Zip source')`,
      fields: "id",
    },
  });
  for (const { id } of (
    (await everything.json()) as { items: { id: string }[] }
  ).items) {
    await page.request.delete(`/api/items/${id}`, { headers: auth() });
    await page.request.delete(`/api/trash/${id}`, { headers: auth() });
  }
});

test("rotating an image saves a new version whose thumbnail is rotated", async ({
  page,
}) => {
  const id = await upload(page, inside, "wide.png", png(60, 30), "image/png");
  const largeSize = async (): Promise<{ w: number; h: number } | null> => {
    const source = await page.request.get(`/api/items/${id}/source`, {
      headers: auth(),
    });
    const content = (await source.json()) as { thumbs: Record<string, string> };
    const hash = content.thumbs.s;
    if (!hash) return null;
    const tokens = await page.request.post("/api/blobs/tokens", {
      headers: auth(),
      data: { hashes: [hash] },
    });
    const t = ((await tokens.json()) as { tokens: Record<string, string> })
      .tokens[hash];
    const bytes = await page.request.get(`/api/blobs/${hash}?t=${t ?? ""}&v=s`);
    const base64 = (await bytes.body()).toString("base64");
    // The page may be navigating or reloading while the poll runs ("Failed to fetch" once): a failed decode is "not yet", and the poll asks again.
    return page
      .evaluate(async (data) => {
        const blob = await (await fetch(`data:image/webp;base64,${data}`)).blob();
        const bitmap = await createImageBitmap(blob);
        return { w: bitmap.width, h: bitmap.height };
      }, base64)
      .catch(() => null);
  };
  await expect.poll(largeSize, { timeout: 30_000 }).toEqual({ w: 60, h: 30 });

  await openSignedIn(page, `/i/${id}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const editor = page.getByTestId("photo-editor");
  await expect(editor).toBeVisible();
  await expect(editor.getByRole("button", { name: "Done" })).toBeDisabled();
  await editor.getByRole("tab", { name: "Crop" }).click();
  await editor.getByRole("button", { name: "Rotate right" }).click();
  await editor.getByRole("button", { name: "Done" }).click();
  await expect(editor).toBeHidden({ timeout: 15_000 });
  await expect.poll(() => versionCount(page, id)).toBe(2);
  await expect.poll(largeSize, { timeout: 30_000 }).toEqual({ w: 30, h: 60 });
});
