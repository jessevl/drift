/**
 * @file item-rename.spec.ts
 * @description An open item can be renamed where people look for it: the pencil beside the breadcrumb's name ("Rename (F2)", shown on hover), the item menu's Rename (its field opens in the breadcrumb), and the name at the top of the side panel's Info. The extension stays; the breadcrumb follows the new name.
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

test("an open document is renamed from its breadcrumb, its menu and the side panel", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const { token, workspace } = await auth(page);
  const stamp = Date.now() % 1_000_000;
  const made = await page.request.post("/api/items/office/new", { headers: { Authorization: token }, data: { workspace, parent: "", kind: "docx", name: `Draft ${stamp}` } });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = (await made.json()) as { id: string };
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("builtin-office")).toBeVisible({ timeout: 30_000 });
  const bar = page.locator("[data-docked-bar]");

  // The pencil shows on hover and turns the crumb's name into its field.
  const pencil = bar.getByRole("button", { name: "Rename (F2)" });
  await bar.getByTestId("crumb-name").hover();
  await expect(pencil).toHaveCSS("opacity", "1");
  await pencil.click();
  const field = bar.getByRole("textbox", { name: `Rename Draft ${stamp}.docx` });
  await expect(field).toHaveValue(`Draft ${stamp}`);
  await field.fill(`Plan ${stamp}`);
  await field.press("Enter");
  await expect(bar.getByTestId("crumb-name")).toHaveText(`Plan ${stamp}.docx`);

  // The item menu's Rename opens the same field in the breadcrumb.
  await bar.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Rename/ }).click();
  const again = bar.getByRole("textbox", { name: `Rename Plan ${stamp}.docx` });
  await expect(again).toBeFocused();
  await again.press("Escape");

  // The side panel's Info renames in place.
  const show = page.getByRole("button", { name: "Show side panel" });
  if (await show.isVisible()) await show.click();
  await page.getByTestId("info-name").click();
  const info = page.getByTestId("info-card").getByRole("textbox", { name: `Rename Plan ${stamp}.docx` });
  await info.fill(`Final plan ${stamp}`);
  await info.press("Enter");
  await expect(page.getByTestId("info-name")).toHaveText(`Final plan ${stamp}.docx`);
  await expect(bar.getByTestId("crumb-name")).toHaveText(`Final plan ${stamp}.docx`);

  const item = await page.request.get(`/api/collections/items/records/${id}`, { headers: { Authorization: token } });
  expect(((await item.json()) as { name: string }).name).toBe(`Final plan ${stamp}.docx`);
  await page.request.delete(`/api/items/${id}`, { headers: { Authorization: token } });
  await page.request.delete(`/api/trash/${id}`, { headers: { Authorization: token } });
});
