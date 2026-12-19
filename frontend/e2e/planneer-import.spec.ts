/**
 * @file planneer-import.spec.ts
 * @description End-to-end tests of the Planneer importer's result: the backend imported the fixture workspace (backend/internal/importer/testdata/planneer) into the demo user's second workspace before serving, and these tests open it. The Pages wiki, Tasks Today, a page with images, and a page with a converted whiteboard embed render; the embed names the `.dboard` file (there is no whiteboard editor yet, so it shows as a card).
 *
 * The tests only read: they never change the imported workspace.
 */
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";

/** Opens the app and switches to the imported workspace through the account menu. */
async function openImported(page: Page, path: string) {
  await openSignedIn(page, "/drive");
  // The workspaces are in the rail's account menu.
  const imported = page.getByRole("list", { name: "Workspaces" }).getByRole("button", { name: /Planneer import/ });
  await page.getByRole("button", { name: /^Account \(/ }).click();
  await imported.click();
  await page.getByRole("button", { name: /^Account \(/ }).click();
  await expect(imported).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Escape");
  await page.goto(path);
  await expect(page.getByRole("main")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
}

test("the Pages wiki shows the imported tree, with the collection as one node and its pages under it", async ({
  page,
}) => {
  await openImported(page, "/pages");
  const tree = page.getByRole("tree", { name: "Pages" });
  await expect(tree.getByRole("treeitem", { name: "Wiki" })).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  await expect(tree.getByRole("treeitem", { name: "Recipes" })).toBeVisible();
  await expect(
    tree.getByRole("treeitem", { name: "Orphaned page" }),
  ).toBeVisible();
  // The collection is one node; its subpages sit under it.
  await expect(
    tree.getByRole("treeitem", { name: /^Meeting notes/ }),
  ).toHaveCount(0);
  await tree.getByRole("treeitem", { name: "Wiki" }).focus();
  await page.keyboard.press("ArrowRight");
  for (const name of [
    /^Getting started/,
    /^Whiteboard ideas/,
    // Names leave the native extension out; the second page of the same name keeps its " (2)".
    /^Meeting notes(?! \(2\))/,
    /^Meeting notes \(2\)/,
    /^A-B tests/,
  ]) {
    await expect(tree.getByRole("treeitem", { name })).toBeVisible();
  }
});

test("Tasks Today lists the imported tasks that are overdue, from the lists and the Inbox", async ({
  page,
}) => {
  await openImported(page, "/tasks/today");
  // Today is the agenda: the overdue tasks sit in one "from earlier" row that counts them and names the oldest.
  const strip = page.getByRole("region", { name: "From earlier", exact: true });
  await expect(strip).toContainText("3 from earlier", {
    timeout: TIMEOUTS.navigation,
  });
  await expect(strip).toContainText("Buy milk and 2 more");
  // All three are there to read in All tasks, from the lists and the Inbox.
  await page.getByRole("tree", { name: "Task views" }).getByRole("treeitem", { name: /^All tasks/ }).click();
  const all = page.getByTestId("task-row");
  await expect(all.filter({ hasText: "Strip wallpaper" })).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  await expect(all.filter({ hasText: "Water the plants" })).toBeVisible();
  await expect(all.filter({ hasText: "Buy milk" })).toBeVisible();

  const tasks = page.getByRole("tree", { name: "Task views" });
  await expect(tasks.getByRole("treeitem", { name: /^Inbox/ })).toBeVisible();
  await expect(
    page.getByRole("treeitem", { name: /^Renovation/ }).first(),
  ).toBeVisible();
});

test("a page with a converted whiteboard shows an embed that names the .dboard file", async ({
  page,
}) => {
  await openImported(page, "/i/wiki00000000004");
  const surface = page.getByTestId("page-editor-surface");
  await expect(surface).toContainText("Sketch below.", {
    timeout: TIMEOUTS.navigation,
  });
  await expect(
    page.getByRole("region", {
      name: "Embedded Whiteboard ideas whiteboard",
    }),
  ).toBeVisible();
  // The internal link to another imported page resolves to its name.
  await expect(surface).toContainText("Getting started");
});

test("an imported page shows its images and keeps its subpages", async ({
  page,
}) => {
  await openImported(page, "/i/wiki00000000002");
  const surface = page.getByTestId("page-editor-surface");
  await expect(surface).toContainText("Read the install guide first.", {
    timeout: TIMEOUTS.navigation,
  });
  const images = surface.locator("img");
  await expect(images.first()).toBeVisible();
  await expect
    .poll(() =>
      images
        .first()
        .evaluate(
          (img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
        ),
    )
    .toBe(true);
  // The task link became a link to the task list that holds the task.
  await expect(surface).toContainText("Renovation");
  // Its subpage is listed.
  await expect(page.getByText("Install").first()).toBeVisible();
});
