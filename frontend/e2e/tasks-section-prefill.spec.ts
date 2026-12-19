/**
 * @file tasks-section-prefill.spec.ts
 * @description Regression test: pressing the + of a second section must not clear the list or the section the create dialog starts with. The first + gives a dialog with the list and "Backlog"; after cancelling, the second gives the list and "In Progress".
 * Ported from planneer@a73f6b2:frontend/e2e/verify-section-prefill.spec.ts
 *
 * The list is a `.dtasks` file made for the test, with two sections in its document, shown as a board.
 */
import { expect, test } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import { cleanUp, createList, openApp } from "./tasks-helpers";

test.afterEach(async ({ page }) => {
  await cleanUp(page, "E2E-V ");
});

test("the + of a section starts the dialog with the list and the section, also the second time", async ({
  page,
}) => {
  await openApp(page, "/tasks/today");
  const list = await createList(page, "E2E-V Product Launch", {
    sections: [
      { id: "backlog", name: "Backlog", order: 0 },
      { id: "doing", name: "In Progress", order: 1 },
    ],
    viewSettings: { mode: "board", groupBy: "section" },
  });
  await page.reload();
  await page
    .getByRole("treeitem", { name: /^E2E-V Product Launch/ })
    .click({ timeout: TIMEOUTS.login });
  await expect(page).toHaveURL(new RegExp(`/i/${list}`));

  await page
    .getByRole("button", { name: "Add task to Backlog" })
    .click({ timeout: TIMEOUTS.login });
  const dialog = page.getByRole("dialog", { name: "New task" });
  await expect(dialog).toContainText("Product Launch");
  await expect(dialog.getByRole("button", { name: /^Section/ })).toContainText(
    "Backlog",
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole("button", { name: "Add task to In Progress" }).click();
  const second = page.getByRole("dialog", { name: "New task" });
  // The second click keeps the list and the section too.
  await expect(second).toContainText("Product Launch");
  await expect(second.getByRole("button", { name: /^Section/ })).toContainText(
    "In Progress",
  );

  await second
    .getByRole("combobox", { name: "Task title" })
    .fill("E2E-V in the second column");
  await second.getByRole("button", { name: "Create task" }).click();
  await expect(
    page
      .getByRole("region", { name: "In Progress" })
      .getByText("E2E-V in the second column"),
  ).toBeVisible();
});
