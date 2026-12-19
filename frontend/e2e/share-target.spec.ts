/**
 * @file share-target.spec.ts
 * @description End-to-end test of the PWA share target (Chromium): a multipart POST to /share-target, as the share sheet sends it, is taken by the service worker; the app then asks which folder the file goes to, puts it in the upload tray, and the file lands in the chosen folder.
 *
 * The POST is a real form navigation in the page (the share sheet navigates the same way), so it goes through the worker.
 */
import { devices, expect, test, type Page } from "@playwright/test";
import { createItem, session, uniqueToken } from "./page-helpers";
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

async function removeFolder(page: Page, id: string): Promise<void> {
  const { token } = await session(page);
  await page.request.delete(`/api/items/${id}`, {
    headers: { Authorization: token },
  });
  await page.request.delete(`/api/trash/${id}`, {
    headers: { Authorization: token },
  });
}

test("a file posted to /share-target is uploaded into the chosen folder", async ({
  page,
}) => {
  const token = uniqueToken();
  await openSignedIn(page, "/drive");
  await page.waitForFunction(
    () => navigator.serviceWorker.controller !== null,
    undefined,
    { timeout: 30_000 },
  );
  const folderName = `Shared here ${token}`;
  const folder = await createItem(page, { name: folderName, type: "folder" });
  const fileName = `shared ${token}.txt`;

  try {
    await page.reload();
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
      undefined,
      { timeout: 30_000 },
    );
    await page.evaluate((name) => {
      const form = document.createElement("form");
      form.method = "POST";
      form.action = "/share-target";
      form.enctype = "multipart/form-data";
      const input = document.createElement("input");
      input.type = "file";
      input.name = "files";
      const transfer = new DataTransfer();
      transfer.items.add(
        new File(["shared from another app"], name, { type: "text/plain" }),
      );
      input.files = transfer.files;
      form.append(input);
      document.body.append(form);
      form.submit();
    }, fileName);

    // The worker redirects to the app, which asks where the file goes.
    const dialog = page.getByRole("dialog", {
      name: new RegExp(`Add .${fileName.replace(".", "\\.")}. to`),
    });
    await expect(dialog).toBeVisible({ timeout: TIMEOUTS.login });
    expect(new URL(page.url()).searchParams.has("share")).toBe(false);
    await dialog.getByRole("button", { name: folderName }).click();
    await dialog.getByRole("button", { name: `Add to ${folderName}` }).click();

    // It goes through the upload tray and lands in the folder.
    await expect(
      page
        .getByTestId("upload-row")
        .or(page.getByTestId("upload-chip"))
        .first(),
    ).toBeVisible({ timeout: TIMEOUTS.navigation });
    const { token: auth } = await session(page);
    await expect
      .poll(
        async () => {
          const response = await page.request.get(
            `/api/folders/${folder}/children`,
            { headers: { Authorization: auth } },
          );
          return (
            (await response.json()) as { items: Array<{ name: string }> }
          ).items.map((item) => item.name);
        },
        { timeout: 30_000 },
      )
      .toContain(fileName);
  } finally {
    await removeFolder(page, folder);
  }
});
