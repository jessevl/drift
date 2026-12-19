/**
 * @file builtin-office-save.spec.ts
 * @description Ctrl+S right after typing in the built-in office editor, for each format: the bar ends on "Saved" and stays there (the editors report the last keystroke's change after the save has taken it, which must not leave "Unsaved changes" or a second autosaved version), and the saved file holds what was typed, a spreadsheet's still-open cell entry included.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import { DEMO_STATE } from "./ports";
import { openSignedIn } from "./test-config";

test.use({ storageState: DEMO_STATE, viewport: { width: 1440, height: 900 } });

const FIXTURES = path.join(import.meta.dirname, "fixtures", "preview");

/** The text of every part of an OOXML file, tags removed (typed text can be split over runs). */
function ooxmlText(zip: Buffer): string {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  let text = "";
  for (let i = 0; i < count; i += 1) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const local = zip.readUInt32LE(at + 42);
    const data = zip.subarray(local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)).subarray(0, size);
    text += (method === 8 ? inflateRawSync(data) : data).toString("utf8").replace(/<[^>]+>/g, "");
    at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return text;
}

async function auth(page: Page): Promise<{ token: string; workspace: string }> {
  return page.evaluate(() => {
    const session = JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as { token?: string };
    const space = JSON.parse(localStorage.getItem("drift-workspace") ?? "{}") as { state?: { currentWorkspaceId?: string } };
    return { token: session.token ?? "", workspace: space.state?.currentWorkspaceId ?? "" };
  });
}

async function uploadFixture(page: Page, fixture: string, name: string): Promise<string> {
  const { token, workspace } = await auth(page);
  const response = await page.request.post("/api/uploads/batch", {
    headers: { Authorization: token },
    multipart: { workspace, parent: "", conflict: "suffix", file: { name, mimeType: "application/octet-stream", buffer: readFileSync(path.join(FIXTURES, fixture)) } },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const result = ((await response.json()) as { results: { item?: string }[] }).results[0]?.item;
  expect(result).toBeTruthy();
  return result ?? "";
}

/** The status attribute holds still for 60 frames (about a second): a late change would flip it. */
async function staysSaved(page: Page): Promise<void> {
  await expect(page.getByTestId("builtin-office")).toHaveAttribute("data-save", "saved", { timeout: 30_000 });
  const held = await page.evaluate(
    () =>
      new Promise<boolean>((done) => {
        let frames = 0;
        const tick = () => {
          if (document.querySelector("[data-testid=builtin-office]")?.getAttribute("data-save") !== "saved") return done(false);
          if ((frames += 1) >= 60) return done(true);
          requestAnimationFrame(tick);
        };
        tick();
      }),
  );
  expect(held, "the bar went back to Unsaved changes after the save").toBe(true);
}

const CASES = [
  { kind: "docx", fixture: "letter.docx", canvas: "[data-testid=docx-editor] canvas" },
  { kind: "pptx", fixture: "deck.pptx", canvas: "[data-testid=pptx-slide-canvas]" },
  { kind: "xlsx", fixture: "book.xlsx", canvas: "[data-testid=xlsx-workspace] canvas" },
] as const;

for (const { kind, fixture, canvas } of CASES) {
  test(`${kind}: Ctrl+S right after typing saves the typing and stays saved`, async ({ page }) => {
    await openSignedIn(page, "/drive");
    const id = await uploadFixture(page, fixture, `save-race.${kind}`);
    // An office file's own view is the editor.
    await page.goto(`/i/${id}`);
    await expect(page.locator(canvas).first()).toBeVisible({ timeout: 30_000 });
    const word = `Qz${Date.now() % 100000}x`;
    if (kind === "xlsx") {
      await page.getByTestId("xlsx-name-box").click();
      await page.keyboard.press("Control+a");
      await page.keyboard.type("B8");
      await page.keyboard.press("Enter");
      // Back to the grid the way a person does: a click on the selected cell.
      const cell = await page.locator("[data-testid=xlsx-active-cell],[data-testid=xlsx-focus]").first().boundingBox();
      await page.mouse.click((cell?.x ?? 0) + (cell?.width ?? 0) / 2, (cell?.y ?? 0) + (cell?.height ?? 0) / 2);
    } else if (kind === "pptx") {
      await page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: "Text box" }).click();
      const box = await page.locator(canvas).boundingBox();
      await page.mouse.click((box?.x ?? 0) + 40, (box?.y ?? 0) + (box?.height ?? 0) - 40);
    } else {
      const box = await page.locator(canvas).first().boundingBox();
      await page.mouse.click((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + 200);
      await page.keyboard.press("End");
    }
    await page.keyboard.type(word);
    // No Enter: a spreadsheet's cell entry is still open when Ctrl+S comes.
    await page.keyboard.press("Control+s");
    await staysSaved(page);
    const { token } = await auth(page);
    const file = await page.request.get(`/api/items/${id}/download`, { headers: { Authorization: token } });
    expect(file.ok()).toBe(true);
    expect(ooxmlText(await file.body())).toContain(word);
    // Leave the demo workspace as it was: delete, then empty it from the trash.
    await page.request.delete(`/api/items/${id}`, { headers: { Authorization: token } });
    await page.request.delete(`/api/trash/${id}`, { headers: { Authorization: token } });
  });
}
