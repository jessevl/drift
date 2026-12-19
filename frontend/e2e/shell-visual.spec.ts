/**
 * @file shell-visual.spec.ts
 * @description The axe scan of the three shells and their visual snapshots (Drive, Pages, Tasks at 1440×900 and 390×844, light and dark).
 *
 * Runs as the `visual` project, after every other test: those create and remove items in the shared demo workspace, and
 * a snapshot taken in parallel would catch them half-way.
 */
import { settleFonts } from "./visual-helpers";
import AxeBuilder from "@axe-core/playwright";
import { devices, expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { fileURLToPath } from "node:url";

const HIDE_RECENT = fileURLToPath(
  new URL("./recent-hidden.css", import.meta.url),
);

async function openApp(page: Page, path: string) {
  await openSignedIn(page, path);
  await expect(page.getByRole("main")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
}

const SHELLS = [
  { name: "drive", path: "/drive" },
  { name: "pages", path: "/pages" },
  { name: "tasks", path: "/tasks/inbox" },
];
// A phone is recognised by its user agent and screen, not by the window width alone, so the narrow snapshots emulate one.
const { defaultBrowserType: _browser, ...IPHONE } = devices["iPhone 13"];
void _browser;
const SIZES = [
  { label: "1440x900", use: { viewport: { width: 1440, height: 900 } } },
  {
    label: "390x844",
    use: {
      ...IPHONE,
      deviceScaleFactor: 1,
      viewport: { width: 390, height: 844 },
    },
  },
];

for (const theme of ["light", "dark"] as const) {
  test.describe(`Shell in ${theme} mode`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem(
          "drift-settings",
          JSON.stringify({
            state: { theme: value, sidebar: { recentItemsCount: 5 } },
            version: 1,
          }),
        );
        // The install banner (offered on the phone-sized iOS emulation) is not part of the shell the snapshots show.
        localStorage.setItem(
          "drift-pwa-install-dismissed",
          new Date().toISOString(),
        );
      }, theme);
    });

    for (const shell of SHELLS) {
      test(`${shell.name} has no serious accessibility problems`, async ({
        page,
      }) => {
        await openApp(page, shell.path);
        await expect(page.getByRole("tree").first()).toBeVisible();
        const results = await new AxeBuilder({ page }).analyze();
        const serious = results.violations.filter(
          (v) => v.impact === "serious" || v.impact === "critical",
        );
        expect(
          serious.map(
            (v) =>
              `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ") + " " + (n.any[0]?.message ?? "")).join("; ")})`,
          ),
        ).toEqual([]);
      });

      for (const size of SIZES) {
        test.describe(`${size.label}`, () => {
          test.use(size.use);
          if (size.label === "1440x900" && (theme === "light" || shell.name === "drive")) {
            test(`${shell.name} at ${size.label} matches its snapshot`, { tag: '@visual' }, async ({
              page,
            }) => {
              await openApp(page, shell.path);
              // Realtime keeps a connection open, so the network never idles: wait for the content and the fonts instead.
              await expect(page.getByRole("main")).toBeVisible();
              await expect(
                page.getByRole("navigation", { name: "Views" }),
              ).toBeVisible();
              // The drive shows its listing and the tasks their quick-add field; the Pages landing its templates row; the other views a placeholder until their step builds them.
              const ready =
                shell.name === "drive"
                  ? page.getByRole("grid", { name: /Contents of the drive/ })
                  : shell.name === "tasks"
                    ? page.getByRole("combobox", { name: "Add a task" })
                    : shell.name === "pages"
                      ? page.getByRole("list", { name: "Templates" })
                      : page.getByTestId("stage-placeholder");
              await expect(ready).toBeVisible();
              await settleFonts(page);
              await expect(page).toHaveScreenshot(
                `${shell.name}-${size.label}-${theme}.png`,
                {
                  mask: [
                    page.getByTestId('smart-count'),
                    page.getByLabel("Status"),
                    page.getByTestId("item-time"),
                    page.getByTestId("journal-card"),
                  ],
                  maxDiffPixels: 200,
                  animations: "disabled",
                  stylePath: HIDE_RECENT,
                },
              );
            });
          }
        });
      }
    }
  });
}
