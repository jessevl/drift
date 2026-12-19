/**
 * @file docked-bar.spec.ts
 * @description End-to-end tests of the desktop shell's docked top bar: the breadcrumb and back button, the view's tools, the panel toggle, the side panel's tabs above the panel with Hide, and content that scrolls under the translucent bar.
 */
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";

async function session(
  page: Page,
): Promise<{ token: string; workspace: string }> {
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

async function createFolder(
  page: Page,
  name: string,
  parent = "",
): Promise<string> {
  const { token, workspace } = await session(page);
  const response = await page.request.post("/api/collections/items/records", {
    headers: { Authorization: token },
    data: { workspace, name, type: "folder", parent },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { id: string }).id;
}

async function removeItem(page: Page, id: string): Promise<void> {
  const headers = { Authorization: (await session(page)).token };
  await page.request.delete(`/api/items/${id}`, { headers });
  await page.request.delete(`/api/trash/${id}`, { headers });
}

test.describe("Docked bar", () => {
  let folder = "";

  test.beforeEach(async ({ page }) => {
    await openSignedIn(page, "/drive");
    await expect(page.getByRole("main")).toBeVisible({
      timeout: TIMEOUTS.navigation,
    });
    folder = await createFolder(page, "Dockbar folder");
    // Enough children that the listing scrolls in a 1280x720 stage.
    for (let i = 0; i < 24; i += 1)
      await createFolder(
        page,
        `Dockbar child ${String(i).padStart(2, "0")}`,
        folder,
      );
    await page.goto(`/drive/f/${folder}`);
    await expect(
      page.getByRole("row", { name: /Dockbar child 00/ }),
    ).toBeVisible({ timeout: TIMEOUTS.login });
  });

  test.afterEach(async ({ page }) => {
    await removeItem(page, folder);
  });

  test("holds the breadcrumb (no back chevron), the view tools and the panel toggle in one bar", async ({
    page,
  }) => {
    const bar = page.locator("[data-docked-bar]");
    await expect(bar).toBeVisible();
    await expect(bar.getByRole("button", { name: "Back" })).toHaveCount(0);
    await expect(
      bar.getByRole("navigation", { name: "Breadcrumb" }),
    ).toContainText("Dockbar folder");
    const tools = bar.getByRole("toolbar", { name: "Tools" });
    await expect(tools.getByRole("button", { name: /^Search/ })).toHaveCount(0);
    await expect(
      tools.getByRole("button", { name: "Grid", exact: true }),
    ).toBeVisible();
    await expect(
      tools.getByRole("button", { name: "Show side panel" }),
    ).toBeVisible();

    // Search lives in the rail now and opens the command palette.
    await page
      .getByTestId("rail")
      .getByRole("button", { name: /^Search/ })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Command palette" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");

    // The browser's back leaves the folder for the drive root.
    await page.goBack();
    await expect(page).not.toHaveURL(new RegExp(folder));
  });

  test("the side panel sits under the bar: its heading and Hide are in the bar, and the toggle moves with it", async ({
    page,
  }) => {
    const bar = page.locator("[data-docked-bar]");
    await bar.getByRole("button", { name: "Show side panel" }).click();
    const panel = page.getByTestId("side-panel");
    await expect(panel).toBeVisible();

    // The drive's panel is one scroll: the bar holds its heading, not tabs.
    await expect(bar.getByTestId("side-panel-title")).toBeVisible();
    await expect(bar.getByRole("tablist", { name: "Side panel" })).toHaveCount(0);
    await expect(panel.getByRole("region", { name: "Info" })).toBeVisible();
    // The toggle is now above the panel (one toggle, labelled Hide), not at the end of the tools.
    await expect(
      bar.getByRole("button", { name: "Hide side panel" }),
    ).toHaveCount(1);
    await expect(
      bar
        .getByRole("toolbar", { name: "Tools" })
        .getByRole("button", { name: /side panel/ }),
    ).toHaveCount(0);

    // The panel's top edge is the card's, under the bar: the bar spans both.
    const barBox = await bar.boundingBox();
    const panelBox = await panel.boundingBox();
    expect(
      barBox &&
        panelBox &&
        panelBox.x + panelBox.width <= barBox.x + barBox.width + 1,
    ).toBe(true);
    // The docked pane shares the card but not the bar: the bar starts at the pane's right edge.
    const paneBox = await page
      .locator('[data-frame-card] > aside[aria-label="Sidebar"]')
      .boundingBox();
    expect(
      barBox && paneBox && Math.abs(paneBox.x + paneBox.width - barBox.x) <= 1,
    ).toBe(true);

    await bar.getByRole("button", { name: "Hide side panel" }).click();
    await expect(panel).toBeHidden();
    await expect(
      bar
        .getByRole("toolbar", { name: "Tools" })
        .getByRole("button", { name: "Show side panel" }),
    ).toBeVisible();
  });

  test("the listing scrolls under the translucent bar and starts clear of it", async ({
    page,
  }) => {
    const bar = page.locator("[data-docked-bar]");
    const scroller = page.locator("[data-stage-scroll]").first();
    const first = page.getByRole("row", { name: /Dockbar child 00/ });
    const barBottom = async () => {
      const box = await bar.boundingBox();
      return box ? box.y + box.height : 0;
    };

    // At rest the first row is not covered by the bar.
    const rest = (await first.boundingBox())?.y ?? 0;
    expect(rest).toBeGreaterThanOrEqual((await barBottom()) - 1);

    await scroller.evaluate((el) => {
      el.scrollTop = 300;
    });
    await expect
      .poll(async () => (await first.boundingBox())?.y ?? 0)
      .toBeLessThan(await barBottom());
    // The bar is above the content (it paints over it) and stays where it is.
    expect(await bar.evaluate((el) => getComputedStyle(el).position)).toBe(
      "absolute",
    );
  });
});
