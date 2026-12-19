/**
 * @file settings-appearance.spec.ts
 * @description End-to-end test of the settings page: the theme cards switch the theme, the density choice lands on the page as `data-density` and survives a reload, and the pane's search box jumps to a setting in another section.
 */
import { expect, test } from "@playwright/test";
import { openSettingsPage, openSettingsSection, openSignedIn } from "./test-config";

async function openSettings(page: import("@playwright/test").Page) {
  await openSettingsPage(page);
  await openSettingsSection(page, "Appearance");
  return page.getByRole("main");
}

test.describe("Appearance settings", () => {
  test("picks a theme card and a density, and finds a setting by search", async ({
    page,
  }) => {
    await openSignedIn(page, "/");
    let dialog = await openSettings(page);

    await dialog.getByRole("button", { name: "Dark", exact: true }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await dialog
      .getByRole("button", { name: "Match the system", exact: true })
      .click();

    await expect(page.locator("html")).toHaveAttribute(
      "data-density",
      "comfortable",
    );
    await dialog.getByRole("button", { name: "Compact" }).click();
    await expect(page.locator("html")).toHaveAttribute(
      "data-density",
      "compact",
    );
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute(
      "data-density",
      "compact",
    );

    // Back to the default so later specs see the Comfortable layout.
    dialog = await openSettings(page);
    await dialog.getByRole("button", { name: "Comfortable" }).click();
    await expect(page.locator("html")).toHaveAttribute(
      "data-density",
      "comfortable",
    );

    await page.getByRole("searchbox", { name: "Search settings" }).fill("webdav");
    await page.getByRole("link", { name: /App passwords/ }).click();
    await expect(page).toHaveURL(/\/settings\/devices$/);
    await expect(
      page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Phones and apps", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    // The old address of Security lands on its new page.
    await page.goto("/settings/security");
    await expect(page).toHaveURL(/\/settings\/devices$/);
  });
});
