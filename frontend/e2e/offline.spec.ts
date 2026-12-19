/**
 * @file offline.spec.ts
 * @description End-to-end test of "available offline" on a phone with the service worker running: mark a folder, let the device download it, go offline, open a PDF and an image from it (served from the offline bucket by their hash), edit a page, reconnect, and see the edit reach the server. Also removes the downloads again from Settings → Storage.
 *
 * Runs in the `pwa` project (alone, after the uploads): it takes the network away from the page. The pages and routes are
 * opened once while online, because the development server delivers modules on demand and an unvisited route has nothing to
 * load offline; the production build precaches the whole shell instead (see installable.spec.ts).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { devices, expect, test, type Page } from "@playwright/test";
import { createItem, docOf, firstBlockText, session, uniqueToken } from "./page-helpers";
import { TIMEOUTS, openSignedIn } from "./test-config";

const { defaultBrowserType: _browser, ...IPHONE } = devices["iPhone 13"];
void _browser;
test.use({
  ...IPHONE,
  deviceScaleFactor: 1,
  viewport: { width: 390, height: 844 },
});

// The install banner would sit over the controls; a dismissal is remembered for a day.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      "drift-pwa-install-dismissed",
      new Date().toISOString(),
    ),
  );
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
// A real PDF (the preview fixture), so pdf.js can draw it.
const pdf = () =>
  readFileSync(
    fileURLToPath(new URL("./fixtures/preview/small.pdf", import.meta.url)),
  );

async function upload(
  page: Page,
  folder: string,
  name: string,
  mimeType: string,
  buffer: Buffer,
): Promise<string> {
  const { token, workspace } = await session(page);
  const response = await page.request.post("/api/uploads/batch", {
    headers: { Authorization: token },
    multipart: {
      workspace,
      parent: folder,
      conflict: "replace",
      file: { name, mimeType, buffer },
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return createHash("sha256").update(buffer).digest("hex");
}

async function removeFolder(page: Page, id: string): Promise<void> {
  const { token } = await session(page);
  await page.request.delete(`/api/items/${id}`, {
    headers: { Authorization: token },
  });
  await page.request.delete(`/api/trash/${id}`, {
    headers: { Authorization: token },
  });
}

/** The service worker controls the page (it claims it when it first activates). */
async function waitForWorker(page: Page): Promise<void> {
  await page.waitForFunction(
    () => navigator.serviceWorker.controller !== null,
    undefined,
    { timeout: 30_000 },
  );
}

/** Opens Quick Look on a row of the folder through its menu, and waits for the PDF's first page to be drawn. */
async function previewPdf(page: Page, name: string): Promise<void> {
  const row = page.getByRole("row").filter({ hasText: name });
  await row.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Preview" }).click();
  const dialog = page.getByRole("dialog", { name: /^Quick Look/ });
  await expect(
    dialog.locator('canvas[data-rendered="true"]').first(),
  ).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole("button", { name: "Close Quick Look" }).click();
  await expect(dialog).toHaveCount(0);
}

const offlineEntries = (page: Page) =>
  page.evaluate(
    async () =>
      (await (await caches.open("drift-offline-files")).keys()).length,
  );

test("a folder marked available offline opens its files without a network, and an edit made offline syncs", async ({
  page,
  context,
}) => {
  const token = uniqueToken();
  await openSignedIn(page, "/drive");
  await waitForWorker(page);

  const folderName = `Offline ${token}`;
  const folder = await createItem(page, { name: folderName, type: "folder" });
  const pdfSha = await upload(
    page,
    folder,
    "plan.pdf",
    "application/pdf",
    pdf(),
  );
  const pngSha = await upload(
    page,
    folder,
    "dot.png",
    "image/png",
    Buffer.concat([PNG, Buffer.from(token)]),
  );
  const doc = JSON.stringify({
    b1: {
      id: "b1",
      type: "Paragraph",
      value: [
        {
          id: "e1",
          type: "paragraph",
          children: [{ text: `Original ${token}` }],
          props: { nodeType: "block" },
        },
      ],
      meta: { order: 0, depth: 0 },
    },
  });
  const note = await createItem(page, {
    name: `Note ${token}.dpage`,
    type: "page",
    parent: folder,
    doc,
  });

  try {
    // Mark the folder from its row menu.
    await page.reload();
    await waitForWorker(page);
    const row = page.getByRole("row").filter({ hasText: folderName });
    await expect(row).toBeVisible({ timeout: TIMEOUTS.navigation });
    await row
      .getByRole("button", { name: `Actions for ${folderName}` })
      .click();
    await page.getByRole("menuitem", { name: "More" }).click();
    await page
      .getByRole("menuitem", { name: "Make available offline" })
      .click();
    await expect(
      row.getByRole("img", { name: "Available offline" }),
    ).toBeVisible();

    // The device downloads the two files (the page is synced anyway).
    await expect
      .poll(() => offlineEntries(page), { timeout: 30_000 })
      .toBeGreaterThanOrEqual(2);

    // Warm the routes the offline part uses: the folder, the page and back.
    await row.click();
    await expect(page).toHaveURL(/\/drive\/f\//);
    await expect(
      page
        .getByRole("row")
        .filter({ hasText: "plan.pdf" })
        .getByRole("img", { name: "Available offline" }),
    ).toBeVisible();
    await page
      .getByRole("row")
      .filter({ hasText: `Note ${token}` })
      .click();
    await expect(
      firstBlockText(page),
    ).toBeVisible({ timeout: TIMEOUTS.navigation });
    await page.goBack();
    await expect(page).toHaveURL(/\/drive\/f\//);

    // The viewer's chunk (pdf.js) loads once while online: the chunk is fetched on first use.
    await previewPdf(page, "plan.pdf");

    // Offline.
    await context.setOffline(true);
    await expect(
      page.getByRole("row").filter({ hasText: "plan.pdf" }),
    ).toBeVisible();

    // The PDF and the image come from the offline bucket, by hash, without a token.
    const pdfHead = await page.evaluate(async (sha) => {
      const response = await fetch(`/api/blobs/${sha}`);
      return {
        status: response.status,
        head: (await response.text()).slice(0, 5),
      };
    }, pdfSha);
    expect(pdfHead).toEqual({ status: 200, head: "%PDF-" });
    const image = await page.evaluate(async (sha) => {
      const img = new Image();
      img.src = `/api/blobs/${sha}?name=dot.png`;
      await img.decode();
      return { width: img.naturalWidth, height: img.naturalHeight };
    }, pngSha);
    expect(image).toEqual({ width: 1, height: 1 });
    // A range request (what video and audio elements send) is answered from the cached body.
    expect(
      await page.evaluate(
        async (sha) =>
          (
            await fetch(`/api/blobs/${sha}`, {
              headers: { Range: "bytes=0-3" },
            })
          ).status,
        pdfSha,
      ),
    ).toBe(206);

    // The real viewer opens the PDF offline: its hash comes from the device's index, its bytes from the offline bucket.
    await previewPdf(page, "plan.pdf");

    // Edit the page offline.
    await page
      .getByRole("row")
      .filter({ hasText: `Note ${token}` })
      .click();
    const editor = firstBlockText(page);
    await expect(editor).toBeVisible({ timeout: TIMEOUTS.navigation });
    await editor.click();
    await page.waitForTimeout(500);
    await page.keyboard.type(`Written offline ${token}`);
    await expect(page.getByTestId("page-editor-surface")).toContainText(
      `Written offline ${token}`,
    );
    await page.waitForTimeout(1500); // the editor saves to the device after a short pause

    // Reconnect: the edit reaches the server.
    await context.setOffline(false);
    await expect
      .poll(() => docOf(page, note), { timeout: 45_000 })
      .toContain(`Written offline ${token}`);
  } finally {
    await context.setOffline(false);
    await removeFolder(page, folder);
  }
});

test("Settings → Storage shows the downloads and removes them", async ({
  page,
}) => {
  const token = uniqueToken();
  await openSignedIn(page, "/drive");
  await waitForWorker(page);
  const folderName = `Offline storage ${token}`;
  const folder = await createItem(page, { name: folderName, type: "folder" });
  await upload(page, folder, "one.pdf", "application/pdf", pdf());
  try {
    await page.reload();
    const row = page.getByRole("row").filter({ hasText: folderName });
    await row
      .getByRole("button", { name: `Actions for ${folderName}` })
      .click();
    await page.getByRole("menuitem", { name: "More" }).click();
    await page
      .getByRole("menuitem", { name: "Make available offline" })
      .click();
    await expect
      .poll(() => offlineEntries(page), { timeout: 30_000 })
      .toBeGreaterThanOrEqual(1);

    // Storage opens from the More menu on a phone.
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Storage" }).click();
    const device = page.getByTestId("device-storage");
    await expect(device).toContainText(/1 file/);
    await device.getByRole("button", { name: "Remove downloads" }).click();
    await expect(device).toContainText(/0 files/);
    await expect.poll(() => offlineEntries(page)).toBe(0);
    // The mark is gone with the files.
    await page.keyboard.press("Escape");
    await expect(
      row.getByRole("img", { name: "Available offline" }),
    ).toHaveCount(0);
  } finally {
    await removeFolder(page, folder);
  }
});

test("a copy made offline shows at once and is replaced by the server's copy on reconnect", async ({
  page,
  context,
}) => {
  const token = uniqueToken();
  await openSignedIn(page, "/drive");
  await waitForWorker(page);

  const folderName = `Offline copy ${token}`;
  const folder = await createItem(page, { name: folderName, type: "folder" });
  const noteName = `Copy me ${token}`;
  await createItem(page, {
    name: `${noteName}.dpage`,
    type: "page",
    parent: folder,
  });

  try {
    // Warm the folder while online (chunks are fetched on first use).
    await page.reload();
    await waitForWorker(page);
    await page
      .getByRole("row")
      .filter({ hasText: folderName })
      .click({ timeout: TIMEOUTS.navigation });
    await expect(page).toHaveURL(/\/drive\/f\//);
    const row = page.getByRole("row").filter({ hasText: noteName });
    await expect(row).toHaveCount(1, { timeout: TIMEOUTS.navigation });

    await context.setOffline(true);
    await row
      .getByRole("button", { name: `Actions for ${noteName}.dpage` })
      .click();
    await page.getByRole("menuitem", { name: "Make a copy" }).click();

    // The copy is listed before the connection is back.
    await expect(
      page.getByRole("row").filter({ hasText: `${noteName} (2)` }),
    ).toBeVisible({ timeout: TIMEOUTS.navigation });

    await context.setOffline(false);
    await expect
      .poll(
        async () => {
          const { token: auth, workspace } = await session(page);
          const filter = `workspace = "${workspace}" && parent = "${folder}" && deleted = ""`;
          const response = await page.request.get(
            `/api/collections/items/records?filter=${encodeURIComponent(filter)}`,
            { headers: { Authorization: auth } },
          );
          return ((await response.json()) as { items: unknown[] }).items
            .length;
        },
        { timeout: 45_000 },
      )
      .toBe(2);
    await expect(
      page.getByRole("row").filter({ hasText: noteName }),
    ).toHaveCount(2);
  } finally {
    await context.setOffline(false);
    await removeFolder(page, folder);
  }
});

test("offline, a folder not on the device keeps its name in the bar", async ({
  page,
  context,
}) => {
  const token = uniqueToken();
  await openSignedIn(page, "/drive");
  await waitForWorker(page);

  const parentName = `Household ${token}`;
  const parent = await createItem(page, { name: parentName, type: "folder" });
  const childName = `Receipts ${token}`;
  // A folder of only files is not synced: offline, only the listing it is opened from knows it.
  const child = await createItem(page, { name: childName, type: "folder", parent });
  await upload(page, child, "receipt.png", "image/png", PNG);

  try {
    await page.goto(`/drive/f/${parent}`);
    const row = page.getByRole("row").filter({ hasText: childName });
    await expect(row).toHaveCount(1, { timeout: TIMEOUTS.navigation });

    await context.setOffline(true);
    await row.click();
    await expect(page.getByTestId("folder-lookup")).toHaveAttribute("data-state", "offline", { timeout: TIMEOUTS.navigation });
    await expect(page.getByTestId("phone-title")).toHaveText(childName);
    await expect(page.getByTestId("large-title")).toContainText(childName);
  } finally {
    await context.setOffline(false);
    await removeFolder(page, parent);
  }
});
