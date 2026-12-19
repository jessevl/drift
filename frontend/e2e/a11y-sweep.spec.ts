/**
 * @file a11y-sweep.spec.ts
 * @description The axe sweep of every route, in light and dark, at desktop (1440×900) and phone (390×844) width: no serious or critical problems anywhere. Signed-out screens (sign-in, the invite help, the setup claim link, verify e-mail, confirm a new address, Yard's sign-in return) and the Account and Members pages of Settings are included.
 * Read-only apart from the items a test opens at `/drive/f/<id>` or `/i/<id>`: each makes its own "E2E-a11y-<token>" item and removes it afterwards.
 *
 * A route file added to src/routes needs a row in ROUTES (the first test lists the route files and fails for a missing one).
 */
import AxeBuilder from "@axe-core/playwright";
import { devices, expect, test, type Page } from "@playwright/test";
import { readdirSync } from "node:fs";
import { cleanUp, createItem, uniqueToken } from "./page-helpers";
import { TIMEOUTS, openSettingsPage, openSettingsSection, openSignedIn } from "./test-config";

/** Every route file of src/routes with a path to open. `{folder}` and `{item}` are made by the test. */
const ROUTES: Record<string, string> = {
  "__root.tsx": "/",
  "index.tsx": "/",
  "drive.index.tsx": "/drive",
  "drive.f.$folderId.tsx": "/drive/f/{folder}",
  "drive.activity.tsx": "/drive/activity",
  "drive.duplicates.tsx": "/drive/duplicates",
  "drive.photos.tsx": "/drive/photos",
  "drive.photos_.albums.tsx": "/drive/photos/albums",
  "drive.photos_.duplicates.tsx": "/drive/photos/duplicates",
  "drive.photos_.memories.tsx": "/drive/photos/memories",
  "drive.photos_.memory.$id.tsx": "/drive/photos/memory/none",
  "drive.photos_.map.tsx": "/drive/photos/map",
  "drive.photos_.people.index.tsx": "/drive/photos/people",
  "drive.photos_.people.$id.tsx": "/drive/photos/people/none",
  "drive.photos_.people.review.tsx": "/drive/photos/people/review",
  "drive.linked.$name.tsx": "/drive/linked/none",
  "drive.recent.tsx": "/drive/recent",
  "drive.shared.tsx": "/drive/shared",
  "drive.smart.tsx": "/drive/smart",
  "drive.starred.tsx": "/drive/starred",
  "drive.trash.tsx": "/drive/trash",
  "i.$id.tsx": "/i/{item}",
  "pages.index.tsx": "/pages",
  "pages.today.tsx": "/pages/today",
  "tasks.index.tsx": "/tasks",
  "tasks.$filter.tsx": "/tasks/today",
  "tasks.logbook.tsx": "/tasks/logbook",
  "whiteboards.tsx": "/whiteboards",
  "bases.tsx": "/bases",
  "smart.$slug.tsx": "/smart/unsorted-uploads",
  "claim.$token.tsx": "/claim/none",
  "settings.index.tsx": "/settings",
  "settings.$section.tsx": "/settings/appearance",
  "verify-email.tsx": "/verify-email?token=none",
  "confirm-email-change.tsx": "/confirm-email-change?token=none",
  // Without a request in the link the page refuses it in the sign-in layout.
  "link-device.tsx": "/link-device",
  "suite.callback.tsx": "/suite/callback",
};

/** The routes scanned without a session. */
const SIGNED_OUT = ["/", "/claim/none", "/verify-email?token=none", "/confirm-email-change?token=none", "/suite/callback"];

/** Item views besides the page that `/i/{item}` shows above. */
const ITEM_KINDS: Array<{ type: string; ext: string }> = [
  { type: "whiteboard", ext: ".dboard" },
  { type: "base", ext: ".dbase" },
  { type: "tasks", ext: ".dtasks" },
];

const { defaultBrowserType: _browser, ...IPHONE } = devices["iPhone 13"];
void _browser;

const SIZES = [
  { label: "desktop", use: { viewport: { width: 1440, height: 900 } } },
  { label: "phone", use: { ...IPHONE, viewport: { width: 390, height: 844 } } },
] as const;

async function serious(page: Page): Promise<string[]> {
  await page.evaluate(() => document.fonts.ready);
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => `${n.target.join(" ")} ${n.any[0]?.message ?? ""}`).join("; ")})`);
}

/** Opens a signed-in path, making the folder or page it names, and returns the token to clean up with. */
async function openPath(page: Page, path: string, kind?: { type: string; ext: string }): Promise<string> {
  const token = `E2E-a11y-${uniqueToken()}`;
  await openSignedIn(page, "/drive");
  let target = path;
  if (target.includes("{folder}")) target = target.replace("{folder}", await createItem(page, { type: "folder", name: `${token} folder` }));
  if (target.includes("{item}")) {
    const type = kind?.type ?? "page";
    const id = await createItem(page, { type, name: `${token} item${kind?.ext ?? ".dpage"}` });
    target = target.replace("{item}", id);
  }
  await page.goto(target);
  // Realtime keeps a connection open, so the network never idles: wait for the stage instead.
  await expect(page.getByRole("main").first()).toBeVisible({ timeout: TIMEOUTS.navigation });
  return token;
}

test("every route file has a row in the sweep", () => {
  const files = readdirSync("src/routes").filter((f) => f.endsWith(".tsx") && !f.includes(".test."));
  expect(files.filter((f) => !(f in ROUTES))).toEqual([]);
  expect(Object.keys(ROUTES).filter((f) => !files.includes(f))).toEqual([]);
});

for (const theme of ["light", "dark"] as const) {
  for (const size of SIZES) {
    test.describe(`${theme} at ${size.label}`, () => {
      test.use(size.use);

      test.beforeEach(async ({ page }) => {
        await page.addInitScript((value) => {
          localStorage.setItem("drift-settings", JSON.stringify({ state: { theme: value, sidebar: { recentItemsCount: 5 } }, version: 1 }));
          localStorage.setItem("drift-pwa-install-dismissed", new Date().toISOString());
        }, theme);
      });

      test.describe("signed in", () => {
        let token = "";
        test.afterEach(async ({ page }) => {
          if (token) await cleanUp(page, token);
          token = "";
        });

        for (const [file, path] of Object.entries(ROUTES)) {
          if (SIGNED_OUT.includes(path)) continue;
          test(`${file} (${path})`, async ({ page }) => {
            token = await openPath(page, path);
            expect(await serious(page)).toEqual([]);
          });
        }

        for (const kind of ITEM_KINDS) {
          test(`the ${kind.type} view`, async ({ page }) => {
            token = await openPath(page, "/i/{item}", kind);
            expect(await serious(page)).toEqual([]);
          });
        }

        if (size.label === "desktop") {
          for (const section of ["Profile", "Members", "Storage", "Compass"]) {
            test(`Settings, ${section}`, async ({ page }) => {
              await openPath(page, "/drive");
              await openSettingsPage(page);
              await openSettingsSection(page, section);
              await expect(page.getByTestId(`${section === "Profile" ? "account" : section.toLowerCase()}-settings`)).toBeVisible();
              expect(await serious(page)).toEqual([]);
            });
          }
        }
      });

      test.describe("signed out", () => {
        test.use({ storageState: { cookies: [], origins: [] } });
        for (const path of SIGNED_OUT) {
          test(path, async ({ page }) => {
            await page.goto(path);
            await expect(page.getByRole("heading").first()).toBeVisible({ timeout: TIMEOUTS.navigation });
            expect(await serious(page)).toEqual([]);
          });
        }
        test("Ask for an invite", async ({ page }) => {
          await page.goto("/");
          await page.getByRole("button", { name: "Ask for an invite" }).click();
          await expect(page.getByTestId("invite-help")).toBeVisible();
          expect(await serious(page)).toEqual([]);
        });
      });
    });
  }
}
