/**
 * @file downloads.spec.ts
 * @description End-to-end tests of versions, downloads and storage against the real backend: "Save to drive" turns an inline image into a file that shares its blob (the quota stays the same), the Info panel's Versions section lists, labels and restores versions, a single file and a folder download through the browser, and the storage settings show usage.
 *
 * The inline asset is made through the API: a blob, and a page whose document references it as `asset:<sha>`. "Save to drive" is then the endpoint the block menu calls.
 * Each test works in its own folder at the root of the demo workspace and removes it afterwards.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSettingsPage, openSettingsSection, openSignedIn } from "./test-config";

test.describe.configure({ mode: "serial" });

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

async function api<T>(
  page: Page,
  method: "GET" | "POST" | "DELETE",
  url: string,
  data?: unknown,
): Promise<T> {
  const { token } = await session(page);
  const response = await page.request.fetch(url, {
    method,
    headers: { Authorization: token },
    data,
  });
  expect(response.ok(), `${method} ${url}: ${await response.text()}`).toBe(
    true,
  );
  return (response.status() === 204 ? undefined : await response.json()) as T;
}

async function makeFolder(page: Page, name: string): Promise<string> {
  const { workspace } = await session(page);
  const rec = await api<{ id: string }>(
    page,
    "POST",
    "/api/collections/items/records",
    { workspace, parent: "", name, type: "folder" },
  );
  return rec.id;
}

async function removeFolder(page: Page, id: string): Promise<void> {
  await api(page, "DELETE", `/api/items/${id}`);
  await api(page, "DELETE", `/api/trash/${id}`);
}

/** Uploads a small file through the batch endpoint; "replace" makes a new version of a file of the same name. */
async function upload(
  page: Page,
  folder: string,
  name: string,
  content: Buffer | string,
): Promise<void> {
  const { token, workspace } = await session(page);
  const response = await page.request.post("/api/uploads/batch", {
    headers: { Authorization: token },
    multipart: {
      workspace,
      parent: folder,
      conflict: "replace",
      file: { name, mimeType: "text/plain", buffer: Buffer.from(content) },
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

async function storageUsed(page: Page): Promise<number> {
  const { workspace } = await session(page);
  return (
    await api<{ used: number }>(
      page,
      "GET",
      `/api/workspaces/${workspace}/storage`,
    )
  ).used;
}

test("Save to drive from an image creates a file in the folder that shares the blob", async ({
  page,
}) => {
  await openSignedIn(page, "/drive");
  const { token, workspace } = await session(page);
  const folder = await makeFolder(page, "Downloads test save");
  try {
    // A real 1x1 PNG, unique per run so the blob is new to the workspace.
    const png = Buffer.concat([
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
        "base64",
      ),
      Buffer.from(String(Date.now())),
    ]);
    const sha = createHash("sha256").update(png).digest("hex");
    const uploaded = await page.request.post("/api/blobs", {
      headers: { Authorization: token },
      multipart: {
        workspace,
        file: { name: "pasted.png", mimeType: "image/png", buffer: png },
      },
    });
    expect(uploaded.ok(), await uploaded.text()).toBe(true);
    expect(((await uploaded.json()) as { sha: string }).sha).toBe(sha);

    const doc = JSON.stringify({
      b1: {
        type: "Image",
        value: [{ props: { src: `asset:${sha}` }, children: [{ text: "" }] }],
        meta: { order: 0 },
      },
    });
    await api(page, "POST", "/api/collections/items/records", {
      workspace,
      parent: folder,
      name: "With image.dpage",
      type: "page",
      doc,
    });

    const before = await storageUsed(page);
    const saved = await api<{
      item: {
        id: string;
        name: string;
        parent: string;
        type: string;
        size: number;
        mime: string;
      };
    }>(page, "POST", `/api/assets/${sha}/save`, {
      workspace,
      parent: folder,
      name: "pasted.png",
    });
    expect(saved.item).toMatchObject({
      name: "pasted.png",
      parent: folder,
      type: "file",
      size: png.length,
      mime: "image/png",
    });
    expect(await storageUsed(page)).toBe(before); // the file shares the blob: no new bytes

    // The file's only version points at the same hash (this is what "Make inline copy" reads back).
    const versions = await api<{
      versions: { sha: string; current: boolean }[];
    }>(page, "GET", `/api/items/${saved.item.id}/versions`);
    expect(versions.versions.map((v) => [v.sha, v.current])).toEqual([
      [sha, true],
    ]);

    await page.goto(`/drive/f/${folder}`);
    await expect(page.getByRole("row", { name: /pasted\.png/ })).toBeVisible({
      timeout: TIMEOUTS.navigation,
    });
  } finally {
    await removeFolder(page, folder);
  }
});

test("the Info panel's Versions section lists, labels and restores versions, and a version downloads", async ({
  page,
}) => {
  await openSignedIn(page, "/drive");
  const folder = await makeFolder(page, "Downloads test versions");
  try {
    await openSignedIn(page, `/drive/f/${folder}`);
    // The folder's listing is fetched first: an upload that lands before it is part of it, and one after reaches the open page by realtime.
    await expect(page.getByTestId("children-empty")).toBeVisible({
      timeout: TIMEOUTS.navigation,
    });
    await upload(page, folder, "notes.txt", "first draft");
    await upload(page, folder, "notes.txt", "second draft, longer");
    // This spec is about the Versions section, not about live updates: open the folder again so the row does not depend on a
    // realtime event that can land before the page's subscription is up.
    await openSignedIn(page, `/drive/f/${folder}`);

    const row = page.getByRole("row", { name: /notes\.txt/ });
    await expect(row).toBeVisible({ timeout: TIMEOUTS.navigation });
    await row.click();
    await page.getByRole("button", { name: "Show side panel" }).click();
    // Versions are a section of the Info panel: the compact card says how many, "All versions" drills into the list.
    await expect(page.getByTestId("versions-count")).toHaveText("2");
    await page.getByRole("button", { name: /^All versions/ }).click();

    const rows = page.getByTestId("version-row");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText("Current");

    // Select the older version (its card opens), label it, then restore it: history grows by one and the newest holds the old content.
    await rows.nth(1).locator("button[aria-expanded]").click();
    await page.getByLabel("Label for version 1").fill("First draft");
    await page.getByLabel("Label for version 1").press("Enter");
    await expect(rows.nth(1)).toContainText("First draft");

    await page.getByRole("button", { name: "Restore version 1" }).click();
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText("Current");

    // Downloading a version starts a browser download with the content of that version.
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download version 1" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("notes.txt");
    expect(readFileSync((await file.path()) ?? "", "utf8")).toBe("first draft");
  } finally {
    await removeFolder(page, folder);
  }
});

test("a folder downloads as a zip from the selection pill", async ({
  page,
}) => {
  await openSignedIn(page, "/drive");
  const folder = await makeFolder(page, "Downloads test zip");
  try {
    await upload(page, folder, "a.txt", "alpha");
    await page.goto("/drive");
    const row = page.getByRole("row", { name: /Select Downloads test zip/ });
    await expect(row).toBeVisible({ timeout: TIMEOUTS.navigation });
    await row.click();

    const download = page.waitForEvent("download");
    await page
      .getByTestId("selection-pill")
      .getByRole("button", { name: "Download" })
      .click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("Downloads test zip.zip");
    const bytes = readFileSync((await file.path()) ?? "");
    expect(bytes.subarray(0, 2).toString()).toBe("PK");
    expect(bytes.includes(Buffer.from("Downloads test zip/a.txt"))).toBe(true);
  } finally {
    await removeFolder(page, folder);
  }
});

test("the storage settings show usage, the largest files and the retention", async ({
  page,
}) => {
  await openSignedIn(page, "/drive");
  const folder = await makeFolder(page, "Downloads test storage");
  try {
    await upload(page, folder, "huge-for-the-test.txt", "x".repeat(50_000));
    await openSettingsPage(page);
    await openSettingsSection(page, "Storage");
    const settings = page.getByTestId("storage-settings");
    await expect(
      settings.getByRole("meter", { name: "Space used" }),
    ).toBeVisible({ timeout: TIMEOUTS.navigation });
    await expect(
      settings.getByRole("link", {
        name: "Show huge-for-the-test.txt in drive",
      }),
    ).toBeVisible();
    await settings.getByRole("button", { name: "Change version history" }).click();
    await expect(settings.getByLabel("Versions to keep")).toHaveValue("20");
    await expect(settings.getByLabel("Days to keep")).toHaveValue("30");

    await settings
      .getByRole("link", { name: "Show huge-for-the-test.txt in drive" })
      .click();
    await expect(page).toHaveURL(new RegExp(`/drive/f/${folder}`));
  } finally {
    await removeFolder(page, folder);
  }
});
