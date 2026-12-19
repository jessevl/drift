/**
 * @file drive-visual.spec.ts
 * @description The axe scan and visual snapshots of the Drive listing: the table, grid, visual and cards modes and the selection pill, in light and dark mode at 1440×900, on the starter Pages folder.
 *
 * Runs as the `visual` project, after every other test, like the shell snapshots. The tests choose a mode through the view menu,
 * which saves it on the folder, so each one puts the folder's settings back when it is done. Relative dates ("2 minutes ago")
 * change from run to run and are masked.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { fileURLToPath } from "node:url";

const HIDE_RECENT = fileURLToPath(
  new URL("./recent-hidden.css", import.meta.url),
);

test.describe.configure({ mode: "serial" });

async function openPagesFolder(page: Page) {
  await openSignedIn(page, "/drive");
  await expect(page.getByRole("main")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  await page.getByRole("treeitem", { name: "Pages" }).click();
  await expect(
    page.getByRole("row", { name: /Welcome to Drift/ }),
  ).toBeVisible();
}

async function chooseMode(page: Page, mode: string) {
  // One display switch in the docked bar; its table is called List.
  await page
    .locator("[data-docked-bar]")
    .getByRole("button", { name: mode === "Table" ? "List" : mode, exact: true })
    .click();
  // The mode is saved on the folder and applies a moment later: wait for the table header to come or go.
  await expect(page.getByRole("columnheader", { name: "Name" })).toHaveCount(
    mode === "Table" ? 1 : 0,
  );
}

/** Puts the starter folder's view settings back to none, through the record API. */
async function resetPagesFolder(page: Page) {
  const { token, workspace } = await page.evaluate(() => {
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
  const headers = { Authorization: token };
  const found = await page.request.get("/api/collections/items/records", {
    headers,
    params: {
      filter: `workspace = '${workspace}' && system = 'pages'`,
      fields: "id",
    },
  });
  const id = ((await found.json()) as { items: Array<{ id: string }> }).items[0]
    ?.id;
  if (id)
    await page.request.patch(`/api/collections/items/records/${id}`, {
      headers,
      data: { viewSettings: null },
    });
}

for (const theme of ["light", "dark"] as const) {
  test.describe(`Drive listing in ${theme} mode`, () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem(
          "drift-settings",
          JSON.stringify({
            state: { theme: value, sidebar: { recentItemsCount: 5 } },
            version: 1,
          }),
        );
      }, theme);
    });

    test.afterEach(async ({ page }) => {
      await resetPagesFolder(page);
    });

    for (const mode of ["Table", "Grid", "Visual"]) {
      test(`${mode} has no serious accessibility problems`, async ({
        page,
      }) => {
        await openPagesFolder(page);
        await chooseMode(page, mode);
        await expect(
          page.getByRole("grid", { name: /Contents of Pages/ }),
        ).toBeVisible();
        const results = await new AxeBuilder({ page }).analyze();
        const serious = results.violations.filter(
          (v) => v.impact === "serious" || v.impact === "critical",
        );
        expect(
          serious.map(
            (v) =>
              `${v.id}: ${v.help} (${v.nodes.map((n) => `${n.target.join(" ")} ${n.any[0]?.message ?? ""}`).join("; ")})`,
          ),
        ).toEqual([]);
      });

      if (theme === "light" || mode === "Table") {
        test(`${mode} matches its snapshot`, { tag: '@visual' }, async ({ page }) => {
          await openPagesFolder(page);
          await chooseMode(page, mode);
          await page.evaluate(() => document.fonts.ready);
          await expect(page).toHaveScreenshot(
            `drive-${mode.toLowerCase()}-${theme}.png`,
            {
              mask: [page.getByTestId('smart-count'), page.getByLabel("Status"), page.getByTestId("item-time")],
              maxDiffPixels: 200,
              animations: "disabled",
              stylePath: HIDE_RECENT,
            },
          );
        });
      }
    }

    if (theme === "light") {
      test("the selection pill matches its snapshot", { tag: '@visual' }, async ({ page }) => {
        await openPagesFolder(page);
        await chooseMode(page, "Table");
        await page.getByRole("row", { name: /Welcome to Drift/ }).click();
        await page
          .getByRole("row", { name: /Getting started/ })
          .click({ modifiers: ["ControlOrMeta"] });
        await expect(page.getByTestId("selection-pill")).toBeVisible();
        await page.mouse.move(700, 600);
        await page.evaluate(() => document.fonts.ready);
        await expect(page).toHaveScreenshot(`drive-selection-${theme}.png`, {
          mask: [page.getByTestId('smart-count'), page.getByLabel("Status"), page.getByTestId("item-time")],
          maxDiffPixels: 200,
          animations: "disabled",
          stylePath: HIDE_RECENT,
        });
      });
    }
  });
}
