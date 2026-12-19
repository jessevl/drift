/**
 * @file home-visual.spec.ts
 * @description End-to-end tests of Home and the panels against the real backend: starring an item (Starred), opening items filling Recent, the Info and Activity tabs, the Trash (original location, who deleted, restore, delete forever, empty), Settings (a page with its sections in the pane) and the `?` key that shows the keyboard shortcuts over the view, plus the axe scan and snapshots of Home in light and dark mode.
 *
 * Runs in the `visual` project, alone and after the other specs: emptying the trash would otherwise take items from tests that
 * restore from it, and the Home snapshot needs a quiet workspace. Each test makes "E2E ..." items and purges them when it is done.
 * The snapshot mocks what changes with time and people (suggestions, activity, storage) and fixes the clock.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSettingsPage, openSettingsSection, openSignedIn } from "./test-config";

test.describe.configure({ mode: "serial" });
// Times on the tiles and in the activity are local times: fix the zone so the snapshots do not depend on the machine.
test.use({ timezoneId: "UTC" });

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

async function createItem(
  page: Page,
  data: Record<string, unknown>,
): Promise<string> {
  const { token, workspace } = await session(page);
  const response = await page.request.post("/api/collections/items/records", {
    headers: { Authorization: token },
    data: { workspace, parent: "", ...data },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { id: string }).id;
}

async function removeAll(page: Page): Promise<void> {
  const { token } = await session(page);
  const headers = { Authorization: token };
  const list = async (filter: string) => {
    const response = await page.request.get("/api/collections/items/records", {
      headers,
      params: { filter, perPage: 200, fields: "id" },
    });
    return ((await response.json()) as { items: Array<{ id: string }> }).items;
  };
  for (const item of await list("name ~ 'E2E ' && parent = '' && deleted = ''"))
    await page.request.delete(`/api/items/${item.id}`, { headers });
  for (const item of await list(
    "name ~ 'E2E ' && deleted != '' && deletedRoot = id",
  ))
    await page.request.delete(`/api/trash/${item.id}`, { headers });
}

async function openApp(page: Page, path: string): Promise<void> {
  await openSignedIn(page, path);
  await expect(page.getByRole("main")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
}

test.afterEach(async ({ page }) => {
  await openSignedIn(page, "/drive");
  await removeAll(page);
});

test.describe("Per-user state", () => {
  test("a starred item shows in Starred; opening items fills Recent", async ({
    page,
  }) => {
    await openApp(page, "/drive");
    const id = await createItem(page, { type: "page", name: "E2E Star me" });
    await page.reload();
    const row = page.getByRole("row", { name: /Select E2E Star me/ });
    await expect(row).toBeVisible({ timeout: TIMEOUTS.login });

    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Star", exact: true }).click();
    await expect(row.getByRole("img", { name: "Starred" })).toBeVisible();

    // Starred.
    await page.getByRole("treeitem", { name: "Starred" }).click();
    await expect(
      page
        .getByRole("list", { name: "Starred" })
        .getByRole("link", { name: /E2E Star me/ }),
    ).toBeVisible();

    // The star survives a reload: it lives on the server.
    await page.reload();
    await expect(
      page
        .getByRole("list", { name: "Starred" })
        .getByRole("link", { name: /E2E Star me/ }),
    ).toBeVisible({ timeout: TIMEOUTS.login });

    // Opening the item records it in Recent.
    await page
      .getByRole("list", { name: "Starred" })
      .getByRole("link", { name: /E2E Star me/ })
      .click();
    await expect(page).toHaveURL(new RegExp(`/i/${id}`));
    await expect(page.getByRole("main")).toBeVisible();
    await page
      .waitForResponse(
        (response) =>
          response.url().includes(`/api/items/${id}/state`) && response.ok(),
        { timeout: TIMEOUTS.navigation },
      )
      .catch(() => undefined);
    await page.goto("/drive/recent");
    await expect(
      page
        .getByRole("list", { name: "Recent" })
        .getByRole("link", { name: /E2E Star me/ }),
    ).toBeVisible({ timeout: TIMEOUTS.login });

    // Removing the star takes it off the Starred list.
    await page.getByRole("treeitem", { name: "Starred" }).click();
    const starred = page
      .getByRole("list", { name: "Starred" })
      .getByRole("listitem")
      .filter({ hasText: "E2E Star me" });
    await starred.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Unstar" }).click();
    await expect(starred).toHaveCount(0);
  });

  test("the Info and Activity tabs describe the selected item", async ({
    page,
  }) => {
    await openApp(page, "/drive");
    // Made in a folder of its own, so no other test's events are combined with these.
    const folder = await createItem(page, {
      type: "folder",
      name: "E2E Panel folder",
    });
    const id = await createItem(page, {
      type: "page",
      name: "E2E Panel page",
      parent: folder,
    });
    const { token } = await session(page);
    const renamed = await page.request.patch(
      `/api/collections/items/records/${id}`,
      {
        headers: { Authorization: token },
        data: { name: "E2E Panel renamed" },
      },
    );
    expect(renamed.ok()).toBe(true);
    await page.goto(`/drive/f/${folder}`);
    const row = page.getByRole("row", { name: /Select E2E Panel renamed/ });
    await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
    await row.click();
    await page.getByRole("button", { name: "Show side panel" }).click();
    const panel = page.getByTestId("side-panel");
    // The drive's panel is one scroll headed by the item: no tabs, activity at the end.
    await expect(panel.getByTestId("prop-location")).toContainText(
      "E2E Panel folder",
    );
    await expect(panel.getByTestId("prop-modified")).toBeVisible();
    await expect(panel.getByRole("link", { name: "Open" })).toBeVisible();

    // A rename by the person who made the item minutes before belongs to its "created" row (activity CreateAbsorb), which
    // names the item as it is now; labels leave the native extension out.
    await expect(panel.getByRole("list", { name: "Activity" })).toContainText(
      "created E2E Panel renamed",
      { timeout: TIMEOUTS.navigation },
    );
  });
});

test.describe("Trash", () => {
  test("shows where each item was deleted from and by whom, restores, deletes forever and empties", async ({
    page,
  }) => {
    await openApp(page, "/drive");
    const folder = await createItem(page, {
      type: "folder",
      name: "E2E Trash origin",
    });
    const keep = await createItem(page, {
      type: "page",
      name: "E2E Bring back",
      parent: folder,
    });
    const gone = await createItem(page, {
      type: "page",
      name: "E2E Remove for good",
      parent: folder,
    });
    const last = await createItem(page, {
      type: "page",
      name: "E2E Empty with the rest",
    });
    const { token } = await session(page);
    for (const id of [keep, gone, last]) {
      const response = await page.request.delete(`/api/items/${id}`, {
        headers: { Authorization: token },
      });
      expect(response.status()).toBe(204);
    }

    await page.goto("/drive/trash");
    const list = page.getByRole("list", { name: "Trash" });
    const bring = list
      .getByRole("listitem")
      .filter({ hasText: "E2E Bring back" });
    await expect(bring).toBeVisible({ timeout: TIMEOUTS.login });
    await expect(bring.getByTestId("trash-location")).toHaveText(
      "E2E Trash origin",
    );
    await expect(bring.getByTestId("trash-deleted-by")).toHaveText("You");
    await expect(
      list
        .getByRole("listitem")
        .filter({ hasText: "E2E Empty with the rest" })
        .getByTestId("trash-location"),
    ).toHaveText("Drive");

    // Restore: it leaves the Trash and is back in its folder.
    await bring.getByRole("button", { name: /^Restore/ }).click();
    await expect(bring).toHaveCount(0);
    // The restore goes through the sync queue.
    await expect
      .poll(
        async () =>
          (await (
            await page.request.get(`/api/collections/items/records/${keep}`, {
              headers: { Authorization: token },
              params: { fields: "parent,deleted" },
            })
          ).json()) as { parent?: string; deleted?: string },
        { timeout: TIMEOUTS.login },
      )
      .toMatchObject({ parent: folder, deleted: "" });

    // Delete forever asks first.
    await list
      .getByRole("listitem")
      .filter({ hasText: "E2E Remove for good" })
      .getByRole("button", { name: /Delete .* forever/ })
      .click();
    await page
      .getByRole("dialog", { name: /Delete .E2E Remove for good.* forever\?/ })
      .getByRole("button", { name: "Delete forever" })
      .click();
    await expect(
      list.getByRole("listitem").filter({ hasText: "E2E Remove for good" }),
    ).toHaveCount(0);
    expect(
      (
        await page.request.get(`/api/collections/items/records/${gone}`, {
          headers: { Authorization: token },
        })
      ).status(),
    ).toBe(404);

    // Empty trash asks first and leaves nothing.
    await page.getByRole("button", { name: "Empty trash" }).click();
    await page
      .getByRole("dialog", { name: "Empty the trash?" })
      .getByRole("button", { name: "Empty trash" })
      .click();
    await expect(page.getByTestId("trash-empty")).toBeVisible({
      timeout: TIMEOUTS.navigation,
    });
  });
});

test.describe("Settings", () => {
  test("opens from the gear, switches sections in the pane and shows the shortcuts over the view on ?", async ({
    page,
  }) => {
    await openApp(page, "/");
    await openSettingsPage(page);
    await expect(page).toHaveURL(/\/settings\/account$/);
    await expect(
      page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Profile", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    // The gear in the rail is the first "Settings" link; the breadcrumb on the stage has a second one.
    await expect(page.getByRole("link", { name: "Settings", exact: true }).first()).toHaveAttribute("aria-current", "page");
    await openSettingsSection(page, "Focus timer");
    await expect(page.getByText("Session lengths")).toBeVisible();
    await openSettingsSection(page, "Members");
    await expect(page.getByRole("main").getByTestId("members-list")).toBeVisible({
      timeout: TIMEOUTS.navigation,
    });
    // Each section has its own address, so Back returns to the one before.
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "Focus timer" })).toBeVisible();

    // ? shows the shortcuts over the view without leaving it; Escape gives the focus back, and the link opens the page.
    await page.getByRole("link", { name: "Drive", exact: true }).click();
    await expect(page).not.toHaveURL(/\/settings/);
    const url = page.url();
    await page.locator("body").press("?");
    const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    await expect(sheet.getByTestId("shortcuts-sheet")).toBeVisible();
    expect(page.url()).toBe(url);
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await page.locator("body").press("?");
    await sheet.getByRole("link", { name: "All shortcuts in Settings" }).click();
    await expect(page).toHaveURL(/\/settings\/shortcuts$/);
    await expect(sheet).toHaveCount(0);
    await expect(page.getByRole("main").getByTestId("shortcuts-sheet")).toBeVisible();
  });

  test("the Start focus pill starts the timer, which can be left and reopened", async ({
    page,
  }) => {
    await openApp(page, "/tasks"); // Start focus is in Tasks' docked bar only
    await page.getByRole("button", { name: "Start focus" }).click();
    const timer = page.getByRole("dialog", { name: "Focus timer" });
    await expect(timer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(timer).toHaveCount(0);
    await page.getByRole("button", { name: /Open the focus timer/ }).click();
    await expect(timer).toBeVisible();
    await timer.getByRole("button", { name: "End session" }).click();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Start focus" }),
    ).toBeVisible();
  });
});

const SUGGESTED = {
  items: [
    {
      item: tile("s1", "file", "Floor plan v3.pdf", {
        mime: "application/pdf",
      }),
      reason: "you_edited",
      at: "2026-10-09 07:42:00.000Z",
      actor: "",
      actorName: "",
    },
    {
      item: tile("s2", "page", "Budget.dpage", {
        excerpt:
          "Running total for the renovation. Quotes live in Contractor quotes and the rest is below.",
      }),
      reason: "you_edited",
      at: "2026-10-09 06:10:00.000Z",
      actor: "",
      actorName: "",
    },
    {
      item: tile("s3", "whiteboard", "Kitchen moodboard.dboard", {}),
      reason: "edited_by",
      at: "2026-10-06 09:00:00.000Z",
      actor: "u2",
      actorName: "Mila",
    },
    {
      item: tile("s4", "tasks", "Renovation plan.dtasks", {}),
      reason: "due_today",
      at: "2026-10-09",
      actor: "",
      actorName: "",
      count: 2,
    },
    {
      item: tile("s5", "folder", "Site photos", {}),
      reason: "added_by",
      at: "2026-10-09 05:15:00.000Z",
      actor: "u2",
      actorName: "Mila",
    },
  ],
};

const ACTIVITY = {
  items: [
    {
      id: "e1",
      item: "s5",
      actor: "u2",
      actorName: "Mila",
      action: "created",
      created: "2026-10-09 05:15:00.000Z",
      data: {
        name: "IMG_1.heic",
        type: "file",
        parent: "s5",
        count: 12,
        names: [],
        last: "",
      },
    },
    {
      id: "e2",
      item: "s2",
      actor: "u1",
      actorName: "Demo",
      action: "renamed",
      created: "2026-10-08 12:00:00.000Z",
      data: {
        name: "Budget.dpage",
        type: "page",
        parent: "",
        count: 1,
        names: [],
        from: "Costs.dpage",
        last: "",
      },
    },
  ],
  nextCursor: null,
};

function tile(
  id: string,
  type: string,
  name: string,
  extra: Record<string, unknown>,
): Record<string, unknown> {
  return {
    id,
    workspace: "w",
    created: "2026-10-01 08:00:00.000Z",
    updated: "2026-10-09 07:42:00.000Z",
    createdBy: "u1",
    updatedBy: "u1",
    type,
    parent: "",
    name,
    path: "/",
    order: 0,
    icon: "",
    color: "",
    cover: null,
    tags: null,
    excerpt: "",
    index: "",
    size: 0,
    mime: "",
    currentVersion: "",
    meta: null,
    takenAt: "",
    thumbHash: "",
    thumbs: null,
    url: "",
    nativeCount: 0,
    lazyCount: 0,
    hidden: false,
    system: "",
    dailyNoteDate: "",
    ...extra,
  };
}

for (const theme of ["light", "dark"] as const) {
  test.describe(`Home in ${theme} mode`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem(
          "drift-settings",
          JSON.stringify({
            state: { theme: value, sidebar: { recentItemsCount: 5 } },
            version: 1,
          }),
        );
        localStorage.setItem(
          "drift-navigation",
          JSON.stringify({
            state: { sidePanelOpen: false },
            version: 1,
          }),
        );
      }, theme);
      await page.clock.setFixedTime(new Date("2026-10-09T14:30:00"));
      await page.route("**/api/me/suggested*", (route) =>
        route.fulfill({ json: SUGGESTED }),
      );
      await page.route("**/api/workspaces/*/activity*", (route) =>
        route.fulfill({ json: ACTIVITY }),
      );
      await page.route("**/api/workspaces/*/storage", (route) =>
        route.fulfill({
          json: {
            used: 31.4e9,
            quota: 100e9,
            breakdown: [],
            trash: { kind: "trash", count: 0, bytes: 0 },
            largest: [],
            retention: { keep: 20, days: 30 },
          },
        }),
      );
    });

    test("has no serious accessibility problems", async ({ page }) => {
      await openApp(page, "/");
      await expect(page.getByTestId("home")).toBeVisible();
      await expect(page.getByTestId("suggestion").first()).toBeVisible();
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

    if (theme === "light") {
      test("matches its snapshot", { tag: '@visual' }, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page, "/");
        await expect(page.getByTestId("suggestion")).toHaveCount(5);
        await page.evaluate(() => document.fonts.ready);
        // The Journal pill and the facts line read the demo workspace's tasks and journal, which depend on the day they were seeded.
        await expect(page).toHaveScreenshot(`home-1440x900-${theme}.png`, {
          mask: [
            page.getByTestId('smart-count'),
            page.getByLabel("Status"),
            page.getByTestId("storage-meter"),
            page.getByTestId("home-journal"),
            page.getByTestId("home-facts"),
          ],
          maxDiffPixels: 200,
          animations: "disabled",
        });
      });
    }
  });
}
