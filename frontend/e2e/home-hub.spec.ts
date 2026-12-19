/**
 * @file home-hub.spec.ts
 * @description End-to-end tests of Home as a Today hub and of the palette as the only search, against the real backend: a task line turns the omnibox into the quick-add field and ↵ makes a task that the Today card lists, a page line makes and opens a page, plain text opens the palette, the rail's Search opens the palette with recent searches and suggested filters, Tab walks the scopes, a typed "pdf" becomes a chip, and there is no /search page.
 *
 * Test data uses the "E2E-hub" prefix and is removed at the end.
 */
import { expect, test } from "@playwright/test";
import { cleanUp, synced, tasksNamed } from "./tasks-helpers";
import { TIMEOUTS, openSignedIn } from "./test-config";

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1440, height: 900 } });

const PREFIX = "E2E-hub";

async function openHome(page: import("@playwright/test").Page): Promise<void> {
  await openSignedIn(page, "/");
  await expect(page.getByTestId("home")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  await synced(page);
}

test.afterEach(async ({ page }) => {
  await openSignedIn(page, "/");
  await cleanUp(page, PREFIX);
  // Pages the test made through the omnibox.
  const token = await page.evaluate(
    () =>
      (JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as { token?: string }).token ?? "",
  );
  const headers = { Authorization: token };
  const list = async (filter: string) =>
    (
      (await (
        await page.request.get("/api/collections/items/records", {
          headers,
          params: { filter, perPage: 50, fields: "id" },
        })
      ).json()) as { items: Array<{ id: string }> }
    ).items;
  for (const item of await list(`name ~ '${PREFIX}' && deleted = ''`))
    await page.request.delete(`/api/items/${item.id}`, { headers });
  for (const item of await list(`name ~ '${PREFIX}' && deleted != '' && deletedRoot = id`))
    await page.request.delete(`/api/trash/${item.id}`, { headers });
});

test("Home is a Today hub: the greeting, facts, the omnibox, the journal, and no root listing", async ({
  page,
}) => {
  await openHome(page);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    /Good (morning|afternoon|evening)/,
  );
  await expect(page.getByTestId("home-facts")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Search or create" })).toBeVisible();
  await expect(page.getByTestId("home-journal")).toBeVisible();
  // The sync state is the dot after the title, as on every screen.
  await expect(page.getByTestId("sync-dot")).toBeVisible();
  // The root listing is gone from Home (it is the Drive's).
  await expect(page.getByRole("grid", { name: /Contents of/ })).toHaveCount(0);
});

test("a task line shows its chips, ↵ creates it, and the facts line counts it", async ({
  page,
}) => {
  await openHome(page);
  const omnibox = page.getByRole("textbox", { name: "Search or create" });
  await omnibox.fill(`task ${PREFIX} Call plumber today #renovation !high`);
  // A task line turns the omnibox into the Tasks quick-add field: a Task mode chip, the chips inside, one line for where it lands.
  const field = page.getByRole("combobox", { name: "Add a task" });
  await expect(field).toBeFocused();
  await expect(page.getByTestId("task-mode")).toHaveText("Task");
  await expect(page.getByTestId("quick-chip")).toHaveText(["Today", "renovation", "P1"]);
  await expect(page.getByText(/Lands in/)).toContainText("Inbox");
  await field.press("Enter");
  // Due today, so the facts line counts it and links to Today in Tasks.
  await expect(
    page.getByTestId("home-facts").getByRole("link", { name: /tasks? due today/ }),
  ).toHaveAttribute("href", "/tasks", { timeout: TIMEOUTS.navigation });
  // The search field is back, empty.
  await expect(omnibox).toHaveValue("");
  await synced(page);
  const [saved] = await tasksNamed(page, PREFIX);
  expect(saved?.dueDate.slice(0, 10)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(saved?.tag).toContain("renovation");
});

test("a page line makes the page and opens it", async ({ page }) => {
  await openHome(page);
  const omnibox = page.getByRole("textbox", { name: "Search or create" });
  await omnibox.fill(`page ${PREFIX} meeting notes`);
  await expect(page.getByTestId("omni-chip")).toHaveText(["Page in Pages"]);
  await omnibox.press("Enter");
  await expect(page).toHaveURL(/\/i\//, { timeout: TIMEOUTS.navigation });
  await synced(page);
});

test("plain text opens the palette with it, and the palette is the only search", async ({
  page,
}) => {
  await openHome(page);
  const omnibox = page.getByRole("textbox", { name: "Search or create" });
  await omnibox.fill("welcome");
  await omnibox.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  await expect(dialog.getByRole("combobox")).toHaveValue("welcome");
  await expect(
    dialog.getByRole("option", { name: /Welcome to Drift/ }).first(),
  ).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press("Escape");

  // There is no search page any more.
  await page.goto("/search?q=welcome");
  await expect(page.getByRole("heading", { name: /^Search$/ })).toHaveCount(0);
});

test("the rail's Search opens the palette: suggested filters, scopes with Tab, a typed word becomes a chip", async ({
  page,
}) => {
  await openHome(page);
  await page
    .getByTestId("rail")
    .getByRole("button", { name: /^Search/ })
    .click();
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  await expect(dialog.getByRole("group", { name: "Try a filter" })).toBeVisible();

  const field = dialog.getByRole("combobox");
  await field.press("Tab");
  await expect(dialog.getByRole("tab", { name: /^Files/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await field.press("Shift+Tab");
  await expect(dialog.getByRole("tab", { name: /^All/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  await field.fill("pdf ");
  await expect(dialog.getByTestId("filter-chip")).toHaveText("PDF");
  await field.press("Backspace");
  await expect(dialog.getByTestId("filter-chip")).toHaveCount(0);

  // ⌘S names the key in the footer once there is something to save.
  await field.fill("welcome");
  await expect(
    dialog.getByRole("button", { name: /Save as smart folder/ }),
  ).toBeVisible();
});
