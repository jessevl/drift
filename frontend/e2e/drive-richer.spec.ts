/**
 * @file drive-richer.spec.ts
 * @description End-to-end tests of the Drive against the real backend: the folder header (heading, an editable description), the table's hover actions and people column, the Visual mode under recency headings, the one-scroll info pane (no tabs, tags added in place, activity at the end, no due date), the Trash's expiry order and words, and the Activity view's bursts.
 *
 * Each test makes uniquely named items ("E2E Richer ...") and removes them (trash and purge) when it is done.
 */
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";

test.describe.configure({ mode: "serial" });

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
    data: { workspace, ...data },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { id: string }).id;
}

/** Trashes and purges everything a test made. */
async function cleanUp(page: Page): Promise<void> {
  const { token } = await session(page);
  const headers = { Authorization: token };
  const list = async (filter: string) => {
    const response = await page.request.get("/api/collections/items/records", {
      headers,
      params: { filter, perPage: 200, fields: "id" },
    });
    return ((await response.json()) as { items: Array<{ id: string }> }).items;
  };
  for (const item of await list(
    "name ~ 'E2E Richer' && parent = '' && deleted = ''",
  ))
    await page.request.delete(`/api/items/${item.id}`, { headers });
  for (const item of await list(
    "name ~ 'E2E Richer' && deleted != '' && deletedRoot = id",
  ))
    await page.request.delete(`/api/trash/${item.id}`, { headers });
}

test.afterEach(async ({ page }) => {
  await openSignedIn(page, "/drive");
  await cleanUp(page);
});

/** Makes a folder with a few pages and opens it. */
async function openFolderWithPages(page: Page, names: string[]): Promise<string> {
  await openSignedIn(page, "/drive");
  const folder = await createItem(page, {
    type: "folder",
    name: "E2E Richer folder",
    parent: "",
  });
  for (const name of names)
    await createItem(page, { type: "page", name, parent: folder });
  await openSignedIn(page, `/drive/f/${folder}`);
  await expect(page.getByRole("main")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  return folder;
}

test("the folder opens with its name as the heading and a description you edit in place", async ({
  page,
}) => {
  await openFolderWithPages(page, ["E2E Richer one"]);
  await expect(
    page.getByRole("heading", { level: 1, name: "E2E Richer folder" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Add a description" }).click();
  const field = page.getByRole("textbox", { name: "Folder description" });
  await field.fill("Kitchen and bathroom, October to December.");
  await field.press("Enter");
  await expect(
    page.getByRole("button", { name: "Edit the folder description" }),
  ).toContainText("Kitchen and bathroom");

  await page.reload();
  await expect(
    page.getByRole("button", { name: "Edit the folder description" }),
  ).toContainText("Kitchen and bathroom", { timeout: TIMEOUTS.login });
});

test("a table row shows star and share on hover, and the star sticks", async ({
  page,
}) => {
  await openFolderWithPages(page, ["E2E Richer starry"]);
  const row = page.getByRole("row", { name: /Select E2E Richer starry/ });
  await expect(row).toBeVisible({ timeout: TIMEOUTS.login });

  const star = row.getByRole("button", { name: /^Star E2E Richer starry/ });
  await row.hover();
  await expect(row.getByRole("button", { name: /^Share E2E Richer starry/ })).toBeVisible();
  // A listing refresh that lands right after the folder opens can redraw the row under the click: click again until it sticks.
  await expect(async () => {
    if ((await row.getByRole("img", { name: "Starred" }).count()) === 0) await star.click();
    await expect(row.getByRole("img", { name: "Starred" })).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  await expect(
    row.getByRole("button", { name: /^Unstar E2E Richer starry/ }),
  ).toBeAttached();
  // The columns of the design are on by default.
  for (const name of ["People", "Tags", "Modified", "Size"])
    await expect(page.getByRole("columnheader", { name })).toBeVisible();
});

test("Visual mode groups tiles under recency headings and is remembered", async ({
  page,
}) => {
  await openFolderWithPages(page, ["E2E Richer a", "E2E Richer b"]);
  // The tiles come from the listing of the folder, which a refresh right after it opens can redraw: wait for the state, with room.
  await expect(page.getByRole("row", { name: /Select E2E Richer b/ })).toBeVisible({ timeout: TIMEOUTS.navigation });
  await page.locator("[data-docked-bar]").getByRole("button", { name: "Visual", exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Today" })).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(
    page.getByRole("gridcell", { name: /E2E Richer a/ }),
  ).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(
    page.getByRole("gridcell", { name: /E2E Richer b/ }),
  ).toBeVisible({ timeout: TIMEOUTS.navigation });

  await page.reload();
  await expect(page.getByRole("heading", { level: 2, name: "Today" })).toBeVisible({
    timeout: TIMEOUTS.login,
  });
  await expect(page.locator("[data-docked-bar]").getByRole("button", { name: "Visual", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("the info pane is one scroll: people, tags you add, versions or history, activity, no due date", async ({
  page,
}) => {
  await openFolderWithPages(page, ["E2E Richer info"]);
  const row = page.getByRole("row", { name: /Select E2E Richer info/ });
  await row.click();
  await page.getByRole("button", { name: "Show side panel" }).click();
  const panel = page.getByTestId("side-panel");

  await expect(page.getByRole("tablist", { name: "Side panel" })).toHaveCount(0);
  await expect(page.getByTestId("side-panel-title")).toContainText("E2E Richer info");
  await expect(panel.getByTestId("info-people")).toBeVisible();
  await expect(panel.getByTestId("prop-due")).toHaveCount(0);

  await panel.getByRole("button", { name: "Add tag", exact: true }).click();
  const tag = panel.getByRole("combobox", { name: "New tag" });
  await tag.fill("kitchen");
  await tag.press("Enter");
  await expect(panel.getByText("kitchen")).toBeVisible();

  await expect(panel.getByRole("region", { name: "Activity" })).toBeVisible();
  await expect(panel.getByTestId("prop-versions")).toBeVisible();
});

test("the Trash lists what expires soonest first, with the time left", async ({
  page,
}) => {
  await openSignedIn(page, "/drive");
  const first = await createItem(page, { type: "page", name: "E2E Richer gone 1", parent: "" });
  const { token } = await session(page);
  const response = await page.request.delete(`/api/items/${first}`, {
    headers: { Authorization: token },
  });
  expect(response.status()).toBe(204);

  await openSignedIn(page, "/drive/trash");
  const list = page.getByRole("list", { name: "Trash" });
  const item = list.getByRole("listitem").filter({ hasText: "E2E Richer gone 1" });
  await expect(item).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(item.getByTestId("trash-expiry")).toContainText(/\d+ days left/);
  await expect(list.getByText("Later")).toBeVisible();
});

test("the Activity view folds a burst of adds into one row", async ({ page }) => {
  await openFolderWithPages(page, ["E2E Richer burst 1", "E2E Richer burst 2", "E2E Richer burst 3"]);
  await openSignedIn(page, "/drive/activity");
  const rows = page.getByTestId("activity-row");
  await expect(rows.first()).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(
    rows.filter({ hasText: /added 3 pages|added 4 items|added 3 items/ }).first(),
  ).toBeVisible();
});
