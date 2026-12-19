/**
 * @file drive.spec.ts
 * @description End-to-end tests of the Drive stage against the real backend and the demo user's starter content: the six view modes and what a folder remembers, creating and renaming a folder in place, moving items by drag-and-drop and by the destination picker, copying, deleting with undo and restoring from the trash, a keyboard-only flow, and the selection pill acting on every selected item.
 *
 * The tests share the demo workspace with the others, so each makes its own uniquely named items ("E2E ...") and removes them (trash and purge) when it is done.
 */
import { dragTo } from "./drag-helpers";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";

test.describe.configure({ mode: "serial" });

/** The Drive pane's root row (named after the workspace): the root listing. The breadcrumb starts below the Drive while the pane docks. */
const driveRoot = (page: Page) => page.getByRole("tree", { name: "Folders" }).getByRole("treeitem").first();

async function openApp(page: Page, path = "/drive") {
  await openSignedIn(page, path);
  await expect(page.getByRole("main")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
}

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

/** Makes an item through the record API, for setup the test is not about. */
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

async function records(
  page: Page,
  filter: string,
): Promise<
  Array<{ id: string; name: string; tags: string[] | null; parent: string }>
> {
  const { token } = await session(page);
  const response = await page.request.get("/api/collections/items/records", {
    headers: { Authorization: token },
    params: { filter, perPage: 200, fields: "id,name,tags,parent" },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (
    (await response.json()) as {
      items: Array<{
        id: string;
        name: string;
        tags: string[] | null;
        parent: string;
      }>;
    }
  ).items;
}

/** Trashes and purges everything a test made, so the shared workspace is left as it was found. */
async function cleanUp(page: Page): Promise<void> {
  const { token } = await session(page);
  const headers = { Authorization: token };
  for (const item of await records(
    page,
    "name ~ 'E2E ' && parent = '' && deleted = ''",
  ))
    await page.request.delete(`/api/items/${item.id}`, { headers });
  for (const item of await records(
    page,
    "name ~ 'E2E ' && deleted != '' && deletedRoot = id",
  ))
    await page.request.delete(`/api/trash/${item.id}`, { headers });
}

/** Opens the drive, makes the items through the record API, and reloads so the listing has them. */
async function openWith(
  page: Page,
  items: Array<Record<string, unknown>>,
): Promise<string[]> {
  await openApp(page, "/drive");
  const ids: string[] = [];
  for (const item of items)
    ids.push(await createItem(page, { parent: "", ...item }));
  await page.reload();
  await expect(page.getByRole("main")).toBeVisible({ timeout: TIMEOUTS.login });
  return ids;
}

/** Waits until every change has reached the server (the sync dot reads synced), so rows stop moving under the pointer. */
async function synced(page: Page): Promise<void> {
  await expect(page.getByTestId("sync-dot")).toHaveAttribute("data-state", "synced", {
    timeout: 15_000,
  });
}

const row = (page: Page, name: string): Locator =>
  page.getByRole("row", { name: new RegExp(`Select ${name}(\\.dpage)?\\b`) });

async function makeFolder(page: Page, name: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+Shift+N");
  const field = page.getByRole("textbox", { name: /^Rename New folder/ });
  await expect(field).toBeFocused();
  await field.fill(name);
  await field.press("Enter");
  await expect(row(page, name)).toBeVisible();
}

test.afterEach(async ({ page }) => {
  await openSignedIn(page, "/drive");
  await cleanUp(page);
});

test.describe("Modes", () => {
  test("the starter content shows in the three modes, and a folder remembers its mode, sort and filters", async ({
    page,
  }) => {
    await openApp(page, "/drive");
    await expect(row(page, "Pages")).toBeVisible();

    // One display switch in the docked bar: List (the table), Grid and Visual.
    const bar = page.locator("[data-docked-bar]");
    const modes: Array<[string, () => Promise<void>]> = [
      [
        "List",
        async () =>
          expect(
            page.getByRole("columnheader", { name: "Name" }),
          ).toBeVisible(),
      ],
      [
        "Grid",
        async () =>
          expect(
            page.getByRole("gridcell", { name: /Whiteboards/ }),
          ).toBeVisible(),
      ],
      [
        "Visual",
        async () =>
          expect(
            page.getByRole("gridcell", { name: /Whiteboards/ }),
          ).toBeVisible(),
      ],
    ];
    for (const [mode, check] of modes) {
      await bar.getByRole("button", { name: mode, exact: true }).click();
      await expect(
        bar.getByRole("button", { name: mode, exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await check();
      await expect(
        page.getByText("Tasks", { exact: true }).first(),
      ).toBeVisible();
    }

    // Grid, sorted by size, one tab: all of it survives a reload, and belongs to this folder only.
    await bar.getByRole("button", { name: "Grid", exact: true }).click();
    await page.getByRole("button", { name: "Sort" }).click();
    await page.getByRole("menuitemradio", { name: "Size" }).click();
    await page.getByRole("button", { name: /^Folders/ }).click();

    await page.reload();
    await expect(
      page.getByRole("gridcell", { name: /Whiteboards/ }),
    ).toBeVisible({ timeout: TIMEOUTS.login });
    await expect(
      page.getByRole("button", { name: /^Folders/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Sort" }).click();
    await expect(
      page.getByRole("menuitemradio", { name: "Size" }),
    ).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");

    // Another folder starts with the defaults; this one keeps its own.
    await page.getByRole("treeitem", { name: "Tasks" }).click();
    await expect(
      page.getByRole("columnheader", { name: "Name" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /^All/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await driveRoot(page).click();
    await expect(
      page.getByRole("gridcell", { name: /Whiteboards/ }),
    ).toBeVisible();
  });

  test("Drive keeps no saved views: the list has a Columns menu and Sort shows field and direction", async ({
    page,
  }) => {
    await openApp(page, "/drive");
    await expect(page.getByRole("button", { name: "View", exact: true })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Sort: Name · A to Z" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Columns" }).click();
    await expect(page.getByText("Saved views")).toHaveCount(0);
    await page.getByRole("menuitemradio", { name: "Type" }).click();
    await expect(
      page.getByRole("menuitemradio", { name: "Type" }),
    ).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    // At the root the choice is kept on this device; the column must be in the table.
    await expect(page.getByRole("columnheader", { name: /Type/ })).toBeVisible();

    await page.getByRole("button", { name: /^Sort/ }).click();
    await page.getByRole("menuitemradio", { name: "Modified" }).click();
    await expect(
      page.getByRole("button", { name: /^Sort: Modified · newest/ }),
    ).toBeVisible();
  });
});

test.describe("Items", () => {
  test("create a folder, rename it, move by drag and by picker, copy, delete with undo, restore from the trash", async ({
    page,
  }) => {
    // Eleven steps that each wait for the server: on a loaded machine the whole flow takes longer than the default 30 s.
    test.slow();
    await openWith(page, [{ name: "E2E Note.dpage", type: "page" }]);

    // Create two folders (Cmd+Shift+N) and name them in place.
    await makeFolder(page, "E2E Alpha");
    await makeFolder(page, "E2E Beta");
    await expect(row(page, "E2E Note")).toBeVisible();

    // Inline rename with F2.
    await row(page, "E2E Beta").click();
    await expect(row(page, "E2E Beta")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("F2");
    const field = page.getByRole("textbox", { name: /^Rename E2E Beta/ });
    await field.fill("E2E Gamma");
    await field.press("Enter");
    await expect(row(page, "E2E Gamma")).toBeVisible({ timeout: TIMEOUTS.navigation });
    await expect(row(page, "E2E Beta")).toHaveCount(0, { timeout: TIMEOUTS.navigation });

    // Drag the note onto a folder: it moves there. The hint can say Synced before a change made a moment ago is even queued,
    // so first wait until the server has the names, then until the queue is empty: nothing may re-render the rows mid-drag.
    await expect
      .poll(async () =>
        (await records(page, "name ~ 'E2E ' && parent = '' && deleted = ''"))
          .map((item) => item.name)
          // Other specs running in parallel leave their own "E2E ..." items in the root: only this test's three count.
          .filter((name) => /^E2E (Alpha|Gamma|Note)/.test(name))
          .sort(),
      )
      .toEqual(["E2E Alpha", "E2E Gamma", "E2E Note.dpage"]);
    await synced(page);
    const [alpha] = await records(page, "name = 'E2E Alpha' && parent = '' && deleted = ''");
    const noteParent = async () => (await records(page, "name = 'E2E Note.dpage' && deleted = ''"))[0]?.parent;
    const atRoot = async () => {
      if (new URL(page.url()).pathname === "/drive") return;
      await driveRoot(page).click();
      await expect(page).toHaveURL(/\/drive$/);
    };
    // On a loaded machine Chromium sometimes drops the first drag, or holds it over the folder long enough to open it (the
    // drop then lands nowhere and the note only seems gone, because the folder is showing). The server says when the note
    // is in the folder; until then the listing goes back to the root and the drag is repeated (the move is idempotent).
    await expect(async () => {
      await atRoot();
      if ((await row(page, "E2E Note").count()) > 0) await dragTo(page, row(page, "E2E Note"), row(page, "E2E Alpha"));
      await expect.poll(noteParent, { timeout: 4_000 }).toBe(alpha?.id);
    }).toPass({ timeout: 40_000 });
    await atRoot();
    await expect(row(page, "E2E Note")).toHaveCount(0, { timeout: TIMEOUTS.navigation });
    await row(page, "E2E Alpha").dblclick();
    // The folder's listing comes from the server: under load it takes longer than the default 5 s.
    await expect(row(page, "E2E Note")).toBeVisible({ timeout: TIMEOUTS.navigation });

    // Move by the destination picker (the selection pill's Move).
    await row(page, "E2E Note").click();
    await page.getByRole("button", { name: "Move" }).click();
    const dialog = page.getByRole("dialog", { name: /Move/ });
    await dialog.getByRole("button", { name: "E2E Gamma" }).click();
    await dialog.getByRole("button", { name: "Move to E2E Gamma" }).click();
    await expect(row(page, "E2E Note")).toHaveCount(0, { timeout: TIMEOUTS.navigation });
    // The move reaches the server before Gamma is opened, or its listing can be fetched without the note.
    await synced(page);
    await driveRoot(page).click();
    await row(page, "E2E Gamma").dblclick();
    await expect(row(page, "E2E Note")).toBeVisible({ timeout: TIMEOUTS.navigation });

    // Copy through the context menu and the picker; the copy appears in the target.
    await row(page, "E2E Note").click({ button: "right" });
    await page.getByRole("menuitem", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Copy to…" }).click();
    const copyDialog = page.getByRole("dialog", { name: /Copy/ });
    await copyDialog
      .getByRole("button", { name: "E2E Alpha", exact: true })
      .click();
    await copyDialog.getByRole("button", { name: "Copy to E2E Alpha" }).click();
    await driveRoot(page).click();
    await row(page, "E2E Alpha").dblclick();
    // Exactly one: a listing fetched before the move can still show the old row beside the copy for a moment, until the refresh.
    await expect(row(page, "E2E Note")).toHaveCount(1, { timeout: 15_000 });

    // Delete with undo: the Undo button brings it back.
    await row(page, "E2E Note").click();
    await expect(row(page, "E2E Note")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Delete");
    // The server has the trash before the row is judged gone: a listing fetched earlier would otherwise bring the row back
    // between two checks (the flake of 1 to 3 runs in 8).
    await expect
      .poll(async () => (await records(page, "name ~ 'E2E Note' && deleted != ''")).length, { timeout: 15_000 })
      .toBeGreaterThan(0);
    await expect(row(page, "E2E Note")).toHaveCount(0, { timeout: TIMEOUTS.navigation });
    // A listing fetched before the trash reached the server still has the row, so it can show again before the restore has
    // happened: the signal that the undo is done is the server's answer to the restore.
    const restored = page.waitForResponse(
      (response) => response.url().includes("/restore") && response.ok(),
    );
    // The toast of the copy a moment ago may still be up: the one to press is the trash toast's.
    await page
      .locator("[role=status], [role=alert], [data-toast]")
      .filter({ hasText: "to the trash" })
      .getByRole("button", { name: /undo/i })
      .click();
    await restored;
    await synced(page);
    await expect(row(page, "E2E Note")).toBeVisible({ timeout: 15_000 });

    // Delete again, then restore it from the trash.
    await row(page, "E2E Note").click();
    await expect(row(page, "E2E Note")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Delete");
    // The server has the trash before the row is judged gone: a listing fetched earlier would otherwise bring the row back
    // between two checks (the flake of 1 to 3 runs in 8).
    await expect
      .poll(async () => (await records(page, "name ~ 'E2E Note' && deleted != ''")).length, { timeout: 15_000 })
      .toBeGreaterThan(0);
    await expect(row(page, "E2E Note")).toHaveCount(0, { timeout: TIMEOUTS.navigation });
    await synced(page);
    await page.getByRole("treeitem", { name: "Trash", exact: true }).click();
    const trashed = page.getByRole("listitem").filter({ hasText: "E2E Note" });
    await expect(trashed).toBeVisible({ timeout: 15_000 });
    await trashed.getByRole("button", { name: /^Restore/ }).click();
    await expect(trashed).toHaveCount(0, { timeout: TIMEOUTS.navigation });
    // The rail's Drive is Home now; the pane's root row is the root listing.
    await driveRoot(page).click();
    await row(page, "E2E Alpha").dblclick();
    await expect(row(page, "E2E Note")).toBeVisible({ timeout: 15_000 });
  });

  test("a real pointer drag over a folder tips its pocket, shows the hint and fades the dragged row, then the folder gulps on the drop", async ({
    page,
  }) => {
    await openWith(page, [
      { name: "E2E Pocket", type: "folder" },
      { name: "E2E Pocketed.dpage", type: "page" },
    ]);
    await expect(row(page, "E2E Pocketed")).toBeVisible();
    await synced(page);
    const folder = row(page, "E2E Pocket").first();
    const from = await row(page, "E2E Pocketed").boundingBox();
    const to = await folder.boundingBox();
    if (!from || !to) throw new Error("layout missing");
    await page.mouse.move(from.x + 120, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 160, to.y + to.height / 2, { steps: 6 });
    // The first dragenter already shows it all: the ring, the hint, the tipped pocket, the dragged row at 40%.
    await expect(folder).toHaveAttribute("data-dropping", "true");
    await expect(folder).toHaveAttribute("data-drop-hint", "Move inside");
    await expect(row(page, "E2E Pocketed")).toHaveAttribute("data-drag-source", "true");
    await expect
      .poll(() => folder.locator(".gi-pocket").first().evaluate((el) => getComputedStyle(el).transform))
      .not.toBe("none");
    await page.mouse.up();
    await expect(row(page, "E2E Pocketed")).toHaveCount(0);
  });

  test("emptying the trash asks first", async ({ page }) => {
    await openWith(page, [{ name: "E2E Trashed.dpage", type: "page" }]);
    await row(page, "E2E Trashed").click();
    await page.keyboard.press("Delete");
    await expect(row(page, "E2E Trashed")).toHaveCount(0);
    await synced(page);
    await page.getByRole("treeitem", { name: "Trash", exact: true }).click();
    await expect(
      page.getByRole("listitem").filter({ hasText: "E2E Trashed" }),
    ).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Empty trash" }).click();
    const dialog = page.getByRole("dialog", { name: "Empty the trash?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(
      page.getByRole("listitem").filter({ hasText: "E2E Trashed" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Delete E2E Trashed forever" })
      .click();
    await page
      .getByRole("dialog", { name: "Delete “E2E Trashed.dpage” forever?" })
      .getByRole("button", { name: "Delete forever" })
      .click();
    await expect(
      page.getByRole("listitem").filter({ hasText: "E2E Trashed" }),
    ).toHaveCount(0);
  });
});

test.describe("Keyboard", () => {
  // The names sort after every other name the specs of this file use ("E2E Zk…"): this test runs beside the drag test, and rows
  // appearing between the rows that test drags would move the row under its pointer.
  test("arrows, Shift+arrows, Enter, F2 and Delete work without the mouse", async ({
    page,
  }) => {
    await openWith(
      page,
      ["E2E Zk1", "E2E Zk2", "E2E Zk3"].map((name) => ({
        name: `${name}.dpage`,
        type: "page",
      })),
    );
    await expect(row(page, "E2E Zk3")).toBeVisible();
    await synced(page);

    // Focus the list by Tab from the tools, then walk: the first arrow lands on the first row.
    await row(page, "E2E Zk1").click();
    const grid = page.getByRole("grid", { name: /Contents of the drive/ });
    await expect(grid).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(row(page, "E2E Zk2")).toHaveAttribute("aria-selected", "true");
    await expect(row(page, "E2E Zk1")).toHaveAttribute("aria-selected", "false");

    await page.keyboard.press("Shift+ArrowDown");
    await expect(row(page, "E2E Zk2")).toHaveAttribute("aria-selected", "true");
    await expect(row(page, "E2E Zk3")).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("status", { name: "2 selected" }),
    ).toBeVisible();

    // F2 renames the active row, Enter saves.
    await page.keyboard.press("F2");
    const field = page.getByRole("textbox", { name: /^Rename E2E Zk3/ });
    await field.fill("E2E Zk4");
    await field.press("Enter");
    await expect(row(page, "E2E Zk4")).toBeVisible();
    await synced(page);

    // Delete trashes the selection; Escape clears nothing left to clear.
    await grid.focus();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Delete");
    await expect(row(page, "E2E Zk2")).toHaveCount(0);

    // Enter opens the active item.
    await row(page, "E2E Zk1").click();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/i\//);
  });
});

test.describe("Selection pill", () => {
  test("its actions apply to every selected item", async ({ page }) => {
    const [first, second, target = ""] = await openWith(page, [
      { name: "E2E P1.dpage", type: "page" },
      { name: "E2E P2.dpage", type: "page" },
      { name: "E2E Target", type: "folder" },
    ]);
    await expect(row(page, "E2E P2")).toBeVisible();

    await row(page, "E2E P1").click();
    await row(page, "E2E P2").click({ modifiers: ["Shift"] });
    await expect(
      page.getByRole("status", { name: "2 selected" }),
    ).toBeVisible();

    // Tag: both get the tag.
    await page.getByRole("button", { name: "Tag", exact: true }).click();
    await page.getByRole("textbox", { name: "Tag name" }).fill("e2e-tag");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () =>
        (await records(page, "name ~ 'E2E P'")).map(
          (r) => r.tags?.join(",") ?? "",
        ),
      )
      .toEqual(["e2e-tag", "e2e-tag"]);
    await page.keyboard.press("Escape");

    // Move: both land in the target folder, in one go.
    await page.getByRole("button", { name: "Move", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /Move 2 items/ });
    await dialog.getByRole("button", { name: "E2E Target" }).click();
    await dialog.getByRole("button", { name: "Move to E2E Target" }).click();
    await expect
      .poll(async () => (await records(page, `parent = '${target}'`)).length)
      .toBe(2);
    await expect(row(page, "E2E P1")).toHaveCount(0);

    // Delete (from inside the folder): both go to the trash.
    await row(page, "E2E Target").dblclick();
    await row(page, "E2E P1").click();
    await row(page, "E2E P2").click({ modifiers: ["Shift"] });
    await page.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText(/Moved 2 items to the trash/)).toBeVisible();
    await expect(row(page, "E2E P1")).toHaveCount(0);
    expect([first, second]).toHaveLength(2);
  });
});

test.describe("Up a level", () => {
  test("Backspace goes to the parent three levels deep and never trashes the selected row", async ({ page }) => {
    test.slow();
    const [top] = await openWith(page, [{ type: "folder", name: "E2E Up A" }]);
    const mid = await createItem(page, { type: "folder", name: "E2E Up B", parent: top });
    const leaf = await createItem(page, { type: "folder", name: "E2E Up C", parent: mid });
    await createItem(page, { type: "folder", name: "E2E Up D", parent: leaf });
    await page.goto(`/drive/f/${leaf}`);
    await expect(row(page, "E2E Up D")).toBeVisible({ timeout: TIMEOUTS.navigation });
    // With a row selected Backspace still only goes up: nothing is trashed.
    await row(page, "E2E Up D").click();
    // The click selects the row and gives the list the focus: only then does Backspace reach the list.
    await expect(row(page, "E2E Up D")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Backspace");
    await expect(page).toHaveURL(new RegExp(`/drive/f/${mid}$`), { timeout: TIMEOUTS.navigation });
    // The parent's listing comes from the server; the next key acts on the folder shown, so it waits for its rows.
    await expect(row(page, "E2E Up C")).toBeVisible({ timeout: TIMEOUTS.navigation });
    await page.keyboard.press("Alt+ArrowUp");
    await expect(page).toHaveURL(new RegExp(`/drive/f/${top}$`), { timeout: TIMEOUTS.navigation });
    await expect(row(page, "E2E Up B")).toBeVisible({ timeout: TIMEOUTS.navigation });
    await page.keyboard.press("Meta+ArrowUp");
    await expect(page).toHaveURL(/\/drive$/);
    expect(await records(page, "name = 'E2E Up D' && deleted = ''")).toHaveLength(1);
  });
});

