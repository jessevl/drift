/**
 * @file shell.spec.ts
 * @description End-to-end tests of the app shell against the real backend and the demo user's starter content: every route renders in the shell and survives a reload, the pane trees show the starter content, the pane's heading in line with the docked bar (the breadcrumb starts below the view while the pane docks), a lazy folder loads through the drive store, and keyboard-only use of the rail, trees and palette. The axe scans and visual snapshots are in shell-visual.spec.ts.
 */
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";

const ROUTES = [
  "/",
  "/drive",
  "/drive/recent",
  "/drive/starred",
  "/drive/trash",
  "/pages",
  "/tasks",
  "/tasks/today",
  "/whiteboards",
];

async function openApp(page: Page, path = "/") {
  await openSignedIn(page, path);
  await expect(page.getByRole("main")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
}

/** Calls the record API as the signed-in user, for setting up data the UI cannot make yet. */
async function createItem(
  page: Page,
  data: Record<string, unknown>,
): Promise<{ id: string }> {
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
  const response = await page.request.post("/api/collections/items/records", {
    headers: { Authorization: token },
    data: { workspace, ...data },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as { id: string };
}

async function authToken(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      (
        JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as {
          token?: string;
        }
      ).token ?? "",
  );
}

/**
 * Trashes and purges an item, so a test leaves the demo workspace as it found it: the snapshots run in parallel with
 * the tests that create items, and must not catch their leftovers.
 */
async function removeItem(page: Page, id: string): Promise<void> {
  const headers = { Authorization: await authToken(page) };
  expect(
    (await page.request.delete(`/api/items/${id}`, { headers })).ok(),
  ).toBe(true);
  expect(
    (await page.request.delete(`/api/trash/${id}`, { headers })).ok(),
  ).toBe(true);
}

test.describe("Routes", () => {
  for (const path of ROUTES) {
    test(`${path} renders in the shell and survives a reload`, async ({
      page,
    }) => {
      await openApp(page, path);
      await expect(
        page.getByRole("navigation", { name: "Views" }),
      ).toBeVisible();
      // Attached, not visible: on a view's own landing the docked pane's heading names it and its crumb is for screen readers only.
      await expect(
        page.getByRole("navigation", { name: "Breadcrumb" }),
      ).toBeAttached();
      await page.reload();
      await expect(page.getByRole("navigation", { name: "Views" })).toBeVisible(
        { timeout: TIMEOUTS.login },
      );
      await expect(page.getByRole("main")).toBeVisible();
      expect(new URL(page.url()).pathname).toBe(path);
    });
  }

  test("an unknown task view says so", async ({ page }) => {
    await openApp(page, "/tasks/nonsense");
    await expect(
      page.getByRole("heading", { name: "Not found" }),
    ).toBeVisible();
  });

  test("an item deep link opens through the registry and survives a reload", async ({
    page,
  }) => {
    await openApp(page, "/pages");
    await page.getByRole("treeitem", { name: "Welcome to Drift" }).click();
    await expect(page).toHaveURL(/\/i\//);
    const path = new URL(page.url()).pathname;
    // The page's title (its file name) is one heading; the starter text has an H1 of its own.
    await expect(page.getByTestId("page-title")).toContainText("Welcome to Drift");

    await page.reload();
    await expect(page.getByTestId("page-title")).toContainText("Welcome to Drift", {
      timeout: TIMEOUTS.login,
    });
    expect(new URL(page.url()).pathname).toBe(path);
    await expect(
      page.getByRole("navigation", { name: "Breadcrumb" }),
    ).toContainText("Welcome to Drift");
  });
});

test.describe("Panes", () => {
  test("the Pages pane shows the starter content as a wiki tree", async ({
    page,
  }) => {
    await openApp(page, "/pages");
    const tree = page.getByRole("tree", { name: "Pages" });
    await expect(
      tree.getByRole("treeitem", { name: "Welcome to Drift" }),
    ).toBeVisible();
    await expect(
      tree.getByRole("treeitem", { name: "Getting started" }),
    ).toBeVisible();
    // A page folder is one node; its subpages sit under it.
    await expect(
      tree.getByRole("treeitem", { name: "Everything is a file" }),
    ).toHaveCount(0);
    await tree.getByRole("treeitem", { name: "Getting started" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(
      tree.getByRole("treeitem", { name: "Everything is a file" }),
    ).toBeVisible();
  });

  test("the Tasks pane lists the views with counts and the starter lists", async ({
    page,
  }) => {
    await openApp(page, "/tasks");
    const views = page.getByRole("tree", { name: "Task views" });
    // A row's name is its label and then what its count counts ("Upcoming, 3 open tasks due today or later"), so match the label at the start.
    for (const name of ["Inbox", "Today", "Upcoming", "All"])
      await expect(views.getByRole("treeitem", { name: new RegExp(`^${name}\\b`) })).toBeVisible();
    await expect(
      page.getByRole("treeitem", { name: /^Getting started/ }).first(),
    ).toBeVisible();
    await expect(views.getByRole("treeitem", { name: /^All/ })).toContainText(
      /\d+/,
    );
  });

  test("the Whiteboards pane lists the starter board", async ({ page }) => {
    await openApp(page, "/whiteboards");
    await expect(
      page.getByRole("treeitem", { name: "First board" }),
    ).toBeVisible();
  });

  test("the Drive pane shows the system folders, and opening a folder with unsynced children loads them through the drive store", async ({
    page,
  }) => {
    await openApp(page, "/drive");
    const folders = page.getByRole("tree", { name: "Folders" });
    await expect(
      folders.getByRole("treeitem", { name: "Pages", exact: true }),
    ).toBeVisible();

    // A folder without native items is not in the sync set; its subfolders arrive from the server listing.
    const photos = await createItem(page, {
      name: "Photos",
      type: "folder",
      parent: "",
    });
    try {
      await createItem(page, {
        name: "Trip",
        type: "folder",
        parent: photos.id,
      });
      await createItem(page, {
        name: "cover.png",
        type: "file",
        parent: photos.id,
        mime: "image/png",
      });
      await page.reload();

      const row = folders.getByRole("treeitem", { name: "Photos" });
      await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
      const listing = page.waitForResponse((r) =>
        r.url().includes(`/api/folders/${photos.id}/children`),
      );
      // The row is a branch once its counts are in; ArrowRight before that does nothing.
      await expect(row).toHaveAttribute("aria-expanded", "false", { timeout: TIMEOUTS.login });
      await row.focus();
      await page.keyboard.press("ArrowRight");
      await listing;
      await expect(
        folders.getByRole("treeitem", { name: "Trip" }),
      ).toBeVisible();
    } finally {
      await removeItem(page, photos.id);
    }
  });
});

test.describe("Tree drag", () => {
  test("a page dragged over the Pages tree shows its drop place on the first dragenter of a fresh load", async ({
    page,
  }) => {
    await openApp(page, "/pages");
    const names = ["E2E Dnd Aa", "E2E Dnd Bb", "E2E Dnd Cc"];
    const ids: string[] = [];
    for (const name of names) {
      ids.push((await createItem(page, { name: `${name}.dpage`, type: "page", parent: "" })).id);
    }
    try {
      // A fresh load: the first drag of the session must already find every row ready.
      await page.reload();
      const tree = page.getByRole("tree", { name: "Pages" });
      const source = tree.getByRole("treeitem", { name: /E2E Dnd Aa/ });
      const target = tree.getByRole("treeitem", { name: /E2E Dnd Bb/ });
      await expect(source).toBeVisible({ timeout: TIMEOUTS.navigation });
      await expect(target).toBeVisible();
      const from = await source.boundingBox();
      const to = await target.boundingBox();
      if (!from || !to) throw new Error("layout missing");
      await page.mouse.move(from.x + 40, from.y + from.height / 2);
      await page.mouse.down();
      // The first dragenter lands on the top quarter of the row: a line before it, at once.
      await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 4 });
      await page.mouse.move(to.x + 40, to.y + 2, { steps: 2 });
      await expect(target).toHaveAttribute("data-drop-zone", "before");
      await page.mouse.move(to.x + 40, to.y + to.height - 2, { steps: 2 });
      await expect(target).toHaveAttribute("data-drop-zone", "after");
      // The middle fills the row.
      await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 2 });
      await expect(target).toHaveAttribute("data-drop-zone", "inside");
      await expect(target).toHaveAttribute("data-dropping", "true");
      await page.mouse.up();
    } finally {
      for (const id of ids) await removeItem(page, id);
    }
  });
});

test.describe("Keyboard", () => {
  test("the rail is reachable with Tab and a view opens with Enter", async ({
    page,
  }) => {
    await openApp(page);
    await page.getByRole("link", { name: "Drift home" }).focus();
    await page.keyboard.press("Tab"); // search
    await page.keyboard.press("Tab"); // the inbox, beside Search before the views
    await expect(page.getByRole("button", { name: /^Inbox/ })).toBeFocused();
    await page.keyboard.press("Tab"); // Drive (Home is the drive root)
    await expect(
      page.getByRole("link", { name: "Drive", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Tab"); // Photos
    await page.keyboard.press("Tab"); // Pages
    await expect(
      page.getByRole("link", { name: "Pages", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/pages$/);
  });

  test("a pane tree moves with the arrow keys and opens with Enter", async ({
    page,
  }) => {
    await openApp(page, "/tasks");
    const views = page.getByRole("tree", { name: "Task views" });
    await views.getByRole("treeitem", { name: /^Inbox/ }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(views.getByRole("treeitem", { name: /^Today/ })).toBeFocused();
    // End goes to the last view, the Logbook.
    await page.keyboard.press("End");
    await expect(views.getByRole("treeitem", { name: /^Logbook/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/tasks\/logbook$/);
  });

  test("the palette opens with Ctrl+K, finds an item, runs it with Enter and closes with Escape", async ({
    page,
  }) => {
    await openApp(page, "/pages");
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "Command palette" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("combobox")).toBeFocused();

    await page.keyboard.type("welcome");
    await expect(dialog.getByRole("option").first()).toContainText(
      "Welcome to Drift",
    );
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/i\//);

    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("the palette runs a command and moves through results with the arrows", async ({
    page,
  }) => {
    await openApp(page);
    await page.keyboard.press("Control+k");
    await page.keyboard.type("go to whiteboards");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/whiteboards$/);

    await page.keyboard.press("Control+k");
    const options = page.getByRole("dialog").getByRole("option");
    await expect(options.first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  });

  test("the side panel opens and hides from the docked bar, its title above it", async ({
    page,
  }) => {
    await openApp(page, "/drive");
    await page.getByRole("button", { name: "Show side panel" }).click();
    const panel = page.getByRole("complementary", { name: "Side panel" });
    await expect(panel).toBeVisible();
    await expect(page.getByTestId("side-panel-title")).toBeVisible();
    await page.getByRole("button", { name: "Hide side panel" }).click();
    await expect(panel).toBeHidden();
  });

  test("the create button makes a page in the Pages view and opens it", async ({
    page,
  }) => {
    await openApp(page, "/pages");
    await page.getByRole("button", { name: "New page" }).first().click();
    await expect(page).toHaveURL(/\/i\//);
    await expect(
      page.getByRole("heading", { name: /^Untitled/ }),
    ).toBeVisible();
    // The page reaches the server through the sync queue; wait for it before removing it there.
    const id = decodeURIComponent(
      new URL(page.url()).pathname.split("/")[2] ?? "",
    );
    const headers = { Authorization: await authToken(page) };
    await expect
      .poll(async () =>
        (
          await page.request.get(`/api/collections/items/records/${id}`, {
            headers,
          })
        ).status(),
      )
      .toBe(200);
    await removeItem(page, id);
  });
});

test.describe("Pane heading", () => {
  const box = async (page: Page, selector: string) => {
    const found = await page.locator(selector).first().boundingBox();
    expect(found, selector).not.toBeNull();
    return found ?? { x: 0, y: 0, width: 0, height: 0 };
  };

  test("the pane's heading is in line with the docked bar, and the breadcrumb starts below the view while the pane docks", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page, "/drive/recent");
    const pane = page.getByRole("complementary", { name: "Sidebar" });
    const head = pane.locator("[data-frame-pane-head]");
    await expect(head.getByRole("heading", { level: 2, name: "Drive" })).toBeVisible();
    await expect(head.getByRole("button", { name: "New folder" })).toBeVisible();
    // The content draws no heading of its own.
    await expect(pane.getByTestId("pane").getByRole("heading", { level: 2 })).toHaveCount(0);
    // One line across the card: the same top, height and hairline as the bar.
    const headBox = await box(page, "[data-frame-pane-head]");
    const barBox = await box(page, "[data-docked-bar]");
    expect(Math.abs(headBox.y - barBox.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(headBox.height - barBox.height)).toBeLessThanOrEqual(1);
    const crumbs = page.locator("[data-docked-bar]").getByRole("navigation", { name: "Breadcrumb" });
    await expect(crumbs).toHaveText("Recent");
    await expect(crumbs.getByRole("link", { name: "Drive" })).toHaveCount(0);

    // Collapsed (⌘\), the pane no longer names the view beside the bar, so the breadcrumb does.
    await page.keyboard.press("Control+Backslash");
    await expect(pane).toHaveCount(0);
    await expect(crumbs.getByRole("link", { name: "Drive" })).toBeVisible();
    await page.keyboard.press("Control+Backslash");
    await expect(pane).toBeVisible();
    await expect(crumbs.getByRole("link", { name: "Drive" })).toHaveCount(0);
  });

  test("the floating pane carries the heading, and the breadcrumb keeps the view", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await openApp(page, "/pages");
    const crumbs = page.locator("[data-docked-bar]").getByRole("navigation", { name: "Breadcrumb" });
    await expect(crumbs).toContainText("Pages");
    await expect(crumbs.locator("#stage-title")).toBeVisible();
    await page.keyboard.press("Control+Backslash");
    const floating = page.getByTestId("compact-pane");
    await expect(floating.locator("[data-frame-pane-head]").getByRole("heading", { level: 2, name: "Pages" })).toBeVisible();
    await expect(floating.getByRole("button", { name: "New page" })).toBeVisible();
    expect(Math.abs((await box(page, '[data-testid="compact-pane"] [data-frame-pane-head]')).height - (await box(page, "[data-docked-bar]")).height)).toBeLessThanOrEqual(1);
  });

  // The Pages, Whiteboards and Bases landings have no heading of their own: their region is named by the view's crumb
  // (`stage-title`), which stays for screen readers while the pane's heading shows the name.
  for (const [path, name] of [["/pages", "Pages"], ["/whiteboards", "Whiteboards"], ["/bases", "Bases"]] as const) {
    test(`on the ${name} landing the docked bar shows only the count, and the crumb still names the stage`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await openApp(page, path);
      await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeVisible();
      const crumbs = page.locator("[data-docked-bar]").getByRole("navigation", { name: "Breadcrumb" });
      await expect(crumbs.getByTestId("landing-count")).toBeVisible();
      await expect(page.locator("#stage-title .sr-only")).toHaveText(name);
      await expect(page.getByRole("main").getByRole("region", { name, exact: true })).toBeAttached();
    });
  }
});

test.describe("Sidebar paper", () => {
  const fill = (page: Page, selector: string) =>
    page.locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor);

  // The pane is white paper (--paper), the same as the stage, by intent: docked (the first column of the stage's card),
  // and floating over the stage on a narrower window. It once asked for --paper-2 and only rendered white because
  // .paper-surface won the cascade.
  test("the docked pane's card and the floating pane are the stage's paper", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page, "/pages");
    const paper = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.backgroundColor = "var(--paper)";
      document.body.append(probe);
      const color = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return color;
    });
    // The rail stands on the canvas; one card holds the docked pane and the stage.
    const frame = page.getByTestId("app-frame");
    await expect(frame.getByTestId("rail")).toBeVisible();
    await expect(frame.locator('[data-frame-card] > [data-testid="rail"]')).toHaveCount(0);
    const card = frame.locator("[data-frame-card]");
    await expect(card.locator(':scope > aside[aria-label="Sidebar"]')).toBeVisible();
    await expect(card.locator("#main")).toHaveCount(1);
    expect(await card.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(paper);

    await page.setViewportSize({ width: 900, height: 800 });
    await page.getByRole("link", { name: "Pages", exact: true }).hover();
    await expect(page.getByTestId("compact-pane")).toBeVisible();
    expect(await fill(page, '[data-testid="compact-pane"]')).toBe(paper);
  });
});
