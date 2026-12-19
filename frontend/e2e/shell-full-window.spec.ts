/**
 * @file shell-full-window.spec.ts
 * @description The section pane's toggle (bar button and Ctrl/Cmd+\) hides and shows the pane in every section and is kept per device; full window (bar button on an open item and Ctrl/Cmd+Shift+\) hides the pane and the side panel, keeps the rail, survives a reload, and is left by the chord or by reopening a panel. A phone has neither button.
 */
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

test("the bar button and Ctrl+\\ hide and show the section pane, kept across a reload", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const pane = page.locator("[data-frame-pane]");
  const toggle = page.getByTestId("pane-toggle");
  await expect(pane).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-label", "Hide sidebar");
  await toggle.click();
  await expect(pane).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-label", "Show sidebar");
  // The rail stays.
  await expect(page.getByRole("navigation").first()).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("pane-toggle")).toHaveAttribute("aria-label", "Show sidebar");
  await expect(pane).toHaveCount(0);

  // Another section keeps the same choice; the shortcut brings the pane back.
  await page.goto("/tasks");
  await expect(page.getByTestId("pane-toggle")).toHaveAttribute("aria-label", "Show sidebar");
  await page.keyboard.press("Control+Backslash");
  await expect(pane).toBeVisible();
  await expect(page.getByTestId("pane-toggle")).toHaveAttribute("aria-label", "Hide sidebar");
});

test("full window hides the pane and the side panel on an open item and is left again", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const { token, workspace } = await auth(page);
  const made = await page.request.post("/api/items/office/new", { headers: { Authorization: token }, data: { workspace, parent: "", kind: "docx", name: `Wide ${Date.now() % 1_000_000}` } });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = (await made.json()) as { id: string };
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("builtin-office")).toBeVisible({ timeout: 30_000 });
  const pane = page.locator("[data-frame-pane]");
  const info = page.getByTestId("info-card");
  const show = page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Show side panel" });
  if (await show.isVisible()) await show.click();
  await expect(info).toBeVisible();

  const full = page.getByTestId("full-window-toggle");
  await expect(full).toHaveAttribute("aria-pressed", "false");
  await full.click();
  await expect(pane).toHaveCount(0);
  await expect(info).toHaveCount(0);
  await expect(full).toHaveAttribute("aria-pressed", "true");

  // Kept per device.
  await page.reload();
  await expect(page.getByTestId("full-window-toggle")).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await expect(pane).toHaveCount(0);

  // The chord leaves it and brings back both, as they showed before; works from inside the editor too.
  await page.getByTestId("builtin-office").click();
  await page.keyboard.press("Control+Shift+Backslash");
  await expect(pane).toBeVisible();
  await expect(info).toBeVisible();

  // Opening a panel leaves full window.
  await page.keyboard.press("Control+Shift+Backslash");
  await expect(full).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Show side panel" }).click();
  await expect(full).toHaveAttribute("aria-pressed", "false");

  await page.request.delete(`/api/items/${id}`, { headers: { Authorization: token } });
});

test("a phone shows neither the pane toggle nor full window", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSignedIn(page, "/drive");
  await expect(page.getByRole("main").first()).toBeVisible();
  await expect(page.getByTestId("pane-toggle")).toHaveCount(0);
  await expect(page.getByTestId("full-window-toggle")).toHaveCount(0);
});
