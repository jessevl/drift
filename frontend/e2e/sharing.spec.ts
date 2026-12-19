/**
 * @file sharing.spec.ts
 * @description End-to-end tests of sharing against the real backend: a folder shared with a password opens in an anonymous browser (password gate, a PDF in the public Quick Look, a zip download) and says "no longer available" after it is revoked from the Shared view; a file request takes two files from an anonymous browser into a folder named after the sender and writes activity entries.
 *
 * Each test works in its own folder at the root of the demo workspace and removes it afterwards. The anonymous visitor is a second browser context without the saved session. They run after the snapshot tests (playwright.config.ts), because they leave links and activity in the demo workspace.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1440, height: 1000 } });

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
  return (
    await api<{ id: string }>(page, "POST", "/api/collections/items/records", {
      workspace,
      parent: "",
      name,
      type: "folder",
    })
  ).id;
}

async function removeFolder(page: Page, id: string): Promise<void> {
  await api(page, "DELETE", `/api/items/${id}`);
  await api(page, "DELETE", `/api/trash/${id}`);
}

async function upload(
  page: Page,
  folder: string,
  name: string,
  mimeType: string,
  buffer: Buffer,
): Promise<void> {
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
}

/** A browser with no sign-in: what a stranger with the link has. */
async function stranger(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    viewport: { width: 1280, height: 900 },
  });
  return context.newPage();
}

/** The serious and critical accessibility problems of the page as it is. */
async function seriousProblems(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map(
      (v) =>
        `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join("; ")})`,
    );
}

/** Selects a folder in the drive and opens its share dialog from the selection pill. */
async function openShareDialog(page: Page, name: string): Promise<void> {
  await openSignedIn(page, "/drive");
  const row = page.getByRole("row", { name: new RegExp(`Select ${name}`) });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.navigation });
  await row.click();
  await page
    .getByRole("toolbar", { name: "Selection actions" })
    .getByRole("button", { name: "Share" })
    .click();
  await expect(page.getByTestId("share-dialog")).toBeVisible();
}

test("a folder shared with a password opens for a stranger, previews a PDF, downloads a zip, and ends when revoked", async ({
  page,
  browser,
}) => {
  await openSignedIn(page, "/drive");
  const folder = await makeFolder(page, "Share test");
  await upload(
    page,
    folder,
    "small.pdf",
    "application/pdf",
    readFileSync(path.join(FIXTURES, "small.pdf")),
  );
  await upload(
    page,
    folder,
    "notes.txt",
    "text/plain",
    readFileSync(path.join(FIXTURES, "notes.txt")),
  );

  try {
    await openShareDialog(page, "Share test");
    const dialog = page.getByTestId("share-dialog");
    // The visitor downloads below, so the link allows it; the password is a switch that reveals its field.
    await dialog.getByRole("button", { name: "More options" }).click();
    await dialog.getByRole("button", { name: "Download", exact: true }).click();
    await dialog.getByRole("switch", { name: "Password" }).click();
    await dialog.getByLabel("Link password").fill("hunter-22");
    await dialog.getByRole("button", { name: "Create link" }).click();
    // The dialog swaps to a confirmation with the address and one Copy button.
    await expect(dialog.getByText("Link ready")).toBeVisible();
    const link = await dialog
      .getByTestId("share-copy-field")
      .locator("input")
      .inputValue();
    expect(link).toMatch(/\/s\/[A-Za-z0-9_-]{43}$/);
    await dialog.getByRole("button", { name: "Back to links" }).click();
    await expect(dialog.getByTestId("share-link-row")).toHaveCount(1);

    const visitor = await stranger(browser);
    await visitor.goto(link);
    await expect(visitor.getByTestId("password-gate")).toBeVisible({
      timeout: TIMEOUTS.navigation,
    });
    await visitor.getByLabel("Password").fill("not-it");
    await visitor.getByRole("button", { name: "Open" }).click();
    await expect(visitor.getByRole("alert")).toContainText(/not right/i);
    await visitor.getByLabel("Password").fill("hunter-22");
    await visitor.getByRole("button", { name: "Open" }).click();

    await expect(visitor.getByTestId("share-title")).toHaveText("Share test", {
      timeout: TIMEOUTS.navigation,
    });
    await expect(visitor.getByTestId("public-tile")).toHaveCount(2);
    // The public page is not the app: no rail, no editor.
    await expect(
      visitor.getByRole("navigation", { name: "Views" }),
    ).toHaveCount(0);

    // No serious accessibility problems, in light and dark.
    expect(await seriousProblems(visitor)).toEqual([]);
    await visitor.emulateMedia({ colorScheme: "dark" });
    await expect(visitor.locator("html")).toHaveClass(/dark/);
    expect(await seriousProblems(visitor)).toEqual([]);
    await visitor.emulateMedia({ colorScheme: "light" });

    // Table and grid.
    await visitor.getByRole("button", { name: "Table" }).click();
    await expect(visitor.getByTestId("public-row")).toHaveCount(2);
    await visitor.getByRole("button", { name: "Grid" }).click();

    // A PDF in the public Quick Look.
    await visitor
      .getByTestId("public-tile")
      .filter({ hasText: "small" })
      .click();
    const look = visitor.getByTestId("public-quicklook");
    await expect(look).toBeVisible();
    await expect(look.locator("canvas").first()).toBeVisible({
      timeout: 20_000,
    });
    await visitor.keyboard.press("Escape");
    await expect(look).toHaveCount(0);

    // The whole folder as a zip.
    const [download] = await Promise.all([
      visitor.waitForEvent("download"),
      visitor.getByTestId("public-download").click(),
    ]);
    expect(download.suggestedFilename()).toBe("Share test.zip");
    const file = await download.path();
    const bytes = readFileSync(file);
    expect(bytes.subarray(0, 2).toString()).toBe("PK");
    expect(bytes.toString("latin1")).toContain("notes.txt");
    expect(bytes.toString("latin1")).toContain("small.pdf");

    // The Shared view lists the link with its counts; revoking it ends the link.
    await openSignedIn(page, "/drive/shared");
    const rowOfLink = page
      .getByTestId("shared-link-row")
      .filter({ hasText: "Share test" });
    await expect(rowOfLink).toBeVisible({ timeout: TIMEOUTS.navigation });
    await expect(rowOfLink.getByTestId("link-status")).toHaveText("Active");
    await expect(rowOfLink).toContainText("Password");
    await rowOfLink.getByRole("button", { name: /^Revoke the link/ }).click();
    await expect(rowOfLink.getByTestId("link-status")).toHaveText("Revoked");

    await visitor.reload();
    await expect(visitor.getByTestId("share-gone")).toContainText(
      "no longer available",
      { timeout: TIMEOUTS.navigation },
    );
    await visitor.context().close();
    await rowOfLink.getByRole("button", { name: /^Remove the link/ }).click();
    await expect(
      page.getByTestId("shared-link-row").filter({ hasText: "Share test" }),
    ).toHaveCount(0);
  } finally {
    await removeFolder(page, folder);
  }
});

test("a file request takes two files from a stranger into a folder with their name, and logs them", async ({
  page,
  browser,
}) => {
  await openSignedIn(page, "/drive");
  const folder = await makeFolder(page, "Request test");
  const { workspace } = await session(page);

  try {
    await openShareDialog(page, "Request test");
    const dialog = page.getByTestId("share-dialog");
    await dialog.getByRole("tab", { name: "Request files" }).click();
    await dialog.getByLabel("Title").fill("Send us the photos");
    await dialog.getByRole("button", { name: "Create request" }).click();
    const link = await dialog
      .getByTestId("share-copy-field")
      .locator("input")
      .inputValue();
    expect(link).toMatch(/\/r\/[A-Za-z0-9_-]{43}$/);

    const visitor = await stranger(browser);
    await visitor.goto(link);
    await expect(visitor.getByTestId("request-title")).toHaveText(
      "Send us the photos",
      { timeout: TIMEOUTS.navigation },
    );
    expect(await seriousProblems(visitor)).toEqual([]);
    // A name is needed before files are taken.
    await visitor
      .getByTestId("request-input")
      .setInputFiles({
        name: "early.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("too early"),
      });
    await expect(visitor.getByRole("alert")).toContainText(/your name/i);
    await expect(visitor.getByTestId("request-file")).toHaveCount(0);

    await visitor.getByLabel("Your name").fill("Ana");
    await visitor.getByTestId("request-input").setInputFiles([
      {
        name: "one.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("first file"),
      },
      {
        name: "two.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("second file"),
      },
    ]);
    await expect(visitor.getByTestId("request-summary")).toHaveText(
      "2 of 2 sent",
      { timeout: 20_000 },
    );
    await visitor.context().close();

    const subfolders = await api<{ items: { id: string; name: string }[] }>(
      page,
      "GET",
      `/api/folders/${folder}/children`,
    );
    expect(subfolders.items.map((item) => item.name)).toEqual(["Ana"]);
    const files = await api<{ items: { name: string }[] }>(
      page,
      "GET",
      `/api/folders/${subfolders.items[0]?.id ?? ""}/children`,
    );
    expect(files.items.map((item) => item.name).sort()).toEqual([
      "one.txt",
      "two.txt",
    ]);

    const activity = await api<{
      items: { action: string; data: { count?: number; by?: string } | null }[];
    }>(page, "GET", `/api/workspaces/${workspace}/activity`);
    const received = activity.items.filter(
      (entry) => entry.action === "file_request_received",
    );
    expect(received.length).toBeGreaterThan(0);
    expect(received[0]?.data?.by).toBe("Ana");
    expect(
      received.reduce((sum, entry) => sum + (entry.data?.count ?? 1), 0),
    ).toBeGreaterThanOrEqual(2);

    // The request shows in the Shared view with its count.
    await openSignedIn(page, "/drive/shared");
    const requestRow = page
      .getByTestId("shared-request-row")
      .filter({ hasText: "Request test" });
    await expect(requestRow).toContainText("2 files received", {
      timeout: TIMEOUTS.navigation,
    });
    await requestRow
      .getByRole("button", { name: /^Close the request/ })
      .click();
    await expect(requestRow.getByTestId("link-status")).toHaveText("Revoked");
    await requestRow
      .getByRole("button", { name: /^Remove the request/ })
      .click();
  } finally {
    await removeFolder(page, folder);
  }
});
