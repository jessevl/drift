/**
 * @file office-formulas.spec.ts
 * @description Formulas typed into the built-in spreadsheet editor stay formulas and compute, in a new workbook and in an uploaded one, when typed at a person's pace right after another entry. Before, the status line's read after the previous entry and the autosave three seconds later both wrote the half-typed entry, so "=SUM(" landed as the text "'=SUM(" and the rest of the typing went nowhere.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { DEMO_STATE } from "./ports";
import { openSignedIn } from "./test-config";

test.use({ storageState: DEMO_STATE, viewport: { width: 1440, height: 900 } });

async function auth(page: Page): Promise<{ token: string; workspace: string }> {
  return page.evaluate(() => {
    const session = JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as { token?: string };
    const space = JSON.parse(localStorage.getItem("drift-workspace") ?? "{}") as { state?: { currentWorkspaceId?: string } };
    return { token: session.token ?? "", workspace: space.state?.currentWorkspaceId ?? "" };
  });
}

async function newWorkbook(page: Page): Promise<string> {
  const { token, workspace } = await auth(page);
  const made = await page.request.post("/api/items/office/new", { headers: { Authorization: token }, data: { workspace, parent: "", kind: "xlsx", name: `Formulas ${Date.now()}` } });
  expect(made.ok(), await made.text()).toBe(true);
  return ((await made.json()) as { id: string }).id;
}

async function uploadWorkbook(page: Page): Promise<string> {
  const { token, workspace } = await auth(page);
  const buffer = readFileSync(path.join(import.meta.dirname, "fixtures", "preview", "book.xlsx"));
  const response = await page.request.post("/api/uploads/batch", {
    headers: { Authorization: token },
    multipart: { workspace, parent: "", conflict: "suffix", file: { name: "formulas.xlsx", mimeType: "application/octet-stream", buffer } },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { results: { item?: string }[] }).results[0]?.item ?? "";
}

/** Selects a cell through the name box, then clicks it, as a person goes back to the grid. */
async function goTo(page: Page, ref: string): Promise<void> {
  await page.getByTestId("xlsx-name-box").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type(ref);
  await page.keyboard.press("Enter");
  const cell = await page.locator("[data-testid=xlsx-active-cell],[data-testid=xlsx-focus]").first().boundingBox();
  await page.mouse.click((cell?.x ?? 0) + (cell?.width ?? 0) / 2, (cell?.y ?? 0) + (cell?.height ?? 0) / 2);
}

/** The formula bar shows `entry` for the cell. */
async function expectEntry(page: Page, ref: string, entry: string): Promise<void> {
  await page.getByTestId("xlsx-name-box").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type(ref);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("xlsx-formula-input")).toHaveValue(entry);
}

for (const kind of ["new", "uploaded"] as const) {
  test(`${kind} workbook: formulas typed at a person's pace stay formulas and compute`, async ({ page }) => {
    await openSignedIn(page, "/drive");
    const id = kind === "new" ? await newWorkbook(page) : await uploadWorkbook(page);
    await page.goto(`/i/${id}`);
    await expect(page.getByTestId("xlsx-name-box")).toBeVisible({ timeout: 30_000 });
    await goTo(page, "H1");
    for (const value of ["1", "2", "3"]) {
      await page.keyboard.type(value);
      await page.keyboard.press("Enter");
    }
    // Right after the last entry, about six keys a second: longer than the status line's read and past an autosave.
    await page.keyboard.type("=SUM(H1:H3)", { delay: 170 });
    await page.keyboard.press("Enter");
    await page.keyboard.type("=AVERAGE(H1:H3)*2", { delay: 170 });
    await page.keyboard.press("Enter");
    await expectEntry(page, "H4", "=SUM(H1:H3)");
    await expectEntry(page, "H5", "=AVERAGE(H1:H3)*2");

    // The two results, read from the status line's sum of the two cells: 6 + 4.
    await goTo(page, "H4");
    await page.keyboard.press("Shift+ArrowDown");
    await expect(page.getByTestId("stage-summary")).toHaveText("Sum 10 · Average 5 · Count 2");

    // The autosave follows once the entries are written.
    await expect(page.getByTestId("builtin-office")).toHaveAttribute("data-save", "saved", { timeout: 20_000 });
    const { token } = await auth(page);
    await page.request.delete(`/api/items/${id}`, { headers: { Authorization: token } });
    await page.request.delete(`/api/trash/${id}`, { headers: { Authorization: token } });
  });
}
