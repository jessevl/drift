/**
 * @file pages-visual.spec.ts
 * @description The visual snapshot of a page folder in light and dark mode at 1440x900, with an axe scan of the same view.
 *
 * Runs as the `visual` project, after the other tests. It makes its own "E2E-P ..." page folder with three subpages and a cover, and removes them afterwards. Times and dates are hidden by e2e/dates-hidden.css and masked.
 */
import AxeBuilder from "@axe-core/playwright";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem, session } from "./page-helpers";

test.describe.configure({ mode: "serial" });

const DATES_HIDDEN = fileURLToPath(
  new URL("./dates-hidden.css", import.meta.url),
);
const PREFIX = "E2E-P ";

function block(
  order: number,
  type: string,
  element: string,
  text: string,
  props: Record<string, unknown> = { nodeType: "block" },
) {
  return {
    id: `b${order}`,
    type,
    meta: { order, depth: 0 },
    value: [{ id: `e${order}`, type: element, children: [{ text }], props }],
  };
}

/** A page folder named "E2E-P Budget" holding its page and three subpages. */
async function seed(page: Page): Promise<string> {
  await openSignedIn(page, "/drive");
  await expect(page.getByRole("main")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  const doc = Object.fromEntries(
    [
      block(
        0,
        "Paragraph",
        "paragraph",
        "Running total for the renovation. Quotes live in the contractor quotes, payments in the schedule below.",
      ),
      block(1, "HeadingTwo", "heading-two", "Open decisions"),
      block(2, "TodoList", "todo-list", "Pick kitchen contractor", {
        nodeType: "block",
        checked: true,
      }),
      block(3, "TodoList", "todo-list", "Confirm tile budget with Mila", {
        nodeType: "block",
        checked: false,
      }),
    ].map((b) => [b.id, b]),
  );
  const index = await createItem(page, {
    type: "page",
    name: `${PREFIX}Budget.dpage`,
    doc,
    cover: { kind: "waves", value: "sand" },
  });
  const { token } = await session(page);
  const promoted = await page.request.post(`/api/items/${index}/promote`, {
    headers: { Authorization: token },
    data: {},
  });
  expect(promoted.ok(), await promoted.text()).toBe(true);
  const folder = ((await promoted.json()) as { folder: { id: string } }).folder
    .id;
  for (const name of ["Kitchen costs", "Bathroom costs", "Payment schedule"]) {
    await createItem(page, {
      type: "page",
      name: `${PREFIX}${name}.dpage`,
      parent: folder,
      doc: {
        b0: block(
          0,
          "Paragraph",
          "paragraph",
          `Notes for ${name.toLowerCase()}.`,
        ),
      },
    });
  }
  return index;
}

for (const theme of ["light", "dark"] as const) {
  test.describe(`Page folder in ${theme} mode`, () => {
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
        localStorage.setItem(
          "drift-navigation",
          JSON.stringify({
            state: { sidePanelOpen: false },
            version: 1,
          }),
        );
      }, theme);
    });

    test.afterEach(async ({ page }) => {
      await cleanUp(page, PREFIX);
    });

    async function open(page: Page): Promise<void> {
      const index = await seed(page);
      await page.goto(`/i/${index}`);
      await expect(page.getByTestId("page-editor-surface")).toBeVisible({
        timeout: TIMEOUTS.navigation,
      });
      await expect(page.getByText("Kitchen costs").first()).toBeVisible({
        timeout: TIMEOUTS.navigation,
      });
      // The folder's counters arrive after its pages: the properties strip settles on 3 subpages and no Convert back.
      await expect(page.getByTestId("page-properties")).toContainText("3 subpages", {
        timeout: TIMEOUTS.navigation,
      });
      await expect(
        page.getByRole("button", { name: "Convert back to page" }),
      ).toHaveCount(0);
      await page.evaluate(() => document.fonts.ready);
    }

    test("has no serious accessibility problems", async ({ page }) => {
      await open(page);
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

    if (theme === "light") {
      test("matches its snapshot", { tag: '@visual' }, async ({ page }) => {
        await open(page);
        await expect(page).toHaveScreenshot(`pages-folder-${theme}.png`, {
          mask: [
            page.getByLabel("Status"),
            page.getByTestId("item-time"),
            page.getByTestId("page-meta-time"),
            page.getByTestId("page-owner"),
          ],
          stylePath: DATES_HIDDEN,
          maxDiffPixels: 200,
          animations: "disabled",
        });
      });
    }
  });
}

test.describe("Pages home", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("matches its snapshot", { tag: '@visual' }, async ({ page }) => {
    await openSignedIn(page, "/pages");
    await expect(page.getByTestId("journal-card")).toBeVisible({
      timeout: TIMEOUTS.navigation,
    });
    await page.evaluate(() => document.fonts.ready);
    await expect(page).toHaveScreenshot("pages-home-light.png", {
      // The pages, the journal and the storage figure change from run to run; the layout around them is what is compared.
      mask: [
        page.getByTestId("journal-card"),
        page.getByRole("list", { name: "Recent pages" }),
        page.getByRole("tree"),
        page.getByTestId("storage-meter"),
      ],
      stylePath: DATES_HIDDEN,
      maxDiffPixels: 200,
      animations: "disabled",
    });
  });
});
