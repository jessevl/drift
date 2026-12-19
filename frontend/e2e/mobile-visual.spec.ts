/**
 * @file mobile-visual.spec.ts
 * @description The phone layouts at 390×844 in light and dark mode: snapshots of a Drive folder, Pages, Tasks and a page; an axe scan; and a check that every control on those screens is a touch target of at least 44 px.
 *
 * Runs as the `visual` project, after the other tests. It makes its own "E2E-M ..." folder with items like the board's
 * (a folder, a page folder with subpages, a task list, a PDF, a sheet) and removes them afterwards. Times are masked.
 */
import AxeBuilder from "@axe-core/playwright";
import { fileURLToPath } from "node:url";
import { devices, expect, test, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";
import { cleanUp, createItem, session } from "./page-helpers";

test.describe.configure({ mode: "serial" });

const { defaultBrowserType: _browser, ...IPHONE } = devices["iPhone 13"];
void _browser;
test.use({
  ...IPHONE,
  deviceScaleFactor: 1,
  viewport: { width: 390, height: 844 },
});

const HIDE_RECENT = fileURLToPath(
  new URL("./recent-hidden.css", import.meta.url),
);
const DATES_HIDDEN = fileURLToPath(
  new URL("./dates-hidden.css", import.meta.url),
);
const PREFIX = "E2E-M ";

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

interface Seeded {
  folder: string;
  page: string;
}

async function seed(page: Page): Promise<Seeded> {
  await openSignedIn(page, "/drive");
  await expect(page.getByRole("main")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  const { token } = await session(page);
  const folder = await createItem(page, {
    type: "folder",
    name: `${PREFIX}Riverside renovation`,
  });
  await createItem(page, {
    type: "folder",
    name: "Contractor quotes",
    parent: folder,
  });
  await createItem(page, {
    type: "folder",
    name: "Site photos",
    parent: folder,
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
    name: "Budget.dpage",
    parent: folder,
    doc,
  });
  const promoted = await page.request.post(`/api/items/${index}/promote`, {
    headers: { Authorization: token },
    data: {},
  });
  expect(promoted.ok(), await promoted.text()).toBe(true);
  const pageFolder = ((await promoted.json()) as { folder: { id: string } })
    .folder.id;
  for (const name of ["Kitchen costs", "Bathroom costs"])
    await createItem(page, {
      type: "page",
      name: `${name}.dpage`,
      parent: pageFolder,
      doc: {
        b0: block(
          0,
          "Paragraph",
          "paragraph",
          `Notes for ${name.toLowerCase()}.`,
        ),
      },
    });
  await createItem(page, {
    type: "tasks",
    name: "Renovation plan.dtasks",
    parent: folder,
  });
  // Files without bytes: the storage meter the other snapshots show must stay at what it was.
  for (const name of ["Floor plan v3.pdf", "Measurements.xlsx"])
    await createItem(page, { type: "file", name, parent: folder });
  return { folder, page: index };
}

/** Controls smaller than 44 px in either direction (the real ones: visible, on screen, not text inside a document). */
async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const selector =
      'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="checkbox"], input:not([type="hidden"]), select, textarea, summary';
    const found: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      if (
        el.closest('[data-slate-editor="true"], .sr-only, [aria-hidden="true"]')
      )
        continue;
      // Links inside running text are exempt (WCAG 2.5.8 "inline"); a skip link is hidden until focused.
      if (el.tagName === "A" && el.closest("p, li, span[data-slate-node]"))
        continue;
      const style = getComputedStyle(el);
      if (
        style.visibility === "hidden" ||
        style.display === "none" ||
        Number(style.opacity) === 0
      )
        continue;
      const box = el.getBoundingClientRect();
      if (
        box.width === 0 ||
        box.height === 0 ||
        box.bottom < 0 ||
        box.top > innerHeight
      )
        continue;
      if (box.width < 43.5 || box.height < 43.5)
        found.push(
          `${el.tagName.toLowerCase()} "${el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 30) ?? ""}" ${Math.round(box.width)}x${Math.round(box.height)}`,
        );
    }
    return found;
  });
}

for (const theme of ["light", "dark"] as const) {
  test.describe(`Phone layouts in ${theme} mode`, () => {
    let ids: Seeded;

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
        localStorage.setItem(
          "drift-pwa-install-dismissed",
          new Date().toISOString(),
        );
      }, theme);
      ids = await seed(page);
    });

    test.afterEach(async ({ page }) => {
      await cleanUp(page, PREFIX);
    });

    const SCREENS: Array<{
      name: string;
      path: () => string;
      ready: (page: Page) => ReturnType<Page["getByRole"]>;
    }> = [
      {
        name: "drive",
        path: () => `/drive/f/${ids.folder}`,
        ready: (page) =>
          page.getByRole("row").filter({ hasText: "Floor plan v3" }),
      },
      {
        name: "pages",
        path: () => "/pages",
        ready: (page) => page.getByRole("list", { name: "Templates" }),
      },
      {
        name: "tasks",
        path: () => "/tasks/inbox",
        ready: (page) => page.getByRole("combobox", { name: "Add a task" }),
      },
      {
        name: "page",
        path: () => `/i/${ids.page}`,
        ready: (page) => page.getByTestId("page-editor-surface"),
      },
    ];

    for (const screen of SCREENS) {
      // The phone shell is shown in light mode for every screen and in dark mode for Tasks only.
      const shot = theme === "light" || screen.name === "tasks";
      test(`${screen.name}: matches the board, has no serious accessibility problems and only 44 px targets`, { tag: shot ? "@visual" : [] }, async ({
        page,
      }) => {
        await page.goto(screen.path());
        await expect(screen.ready(page)).toBeVisible({
          timeout: TIMEOUTS.navigation,
        });
        await expect(
          page.getByRole("navigation", { name: "Views" }),
        ).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        // What the Pages landing lists as recent depends on every spec that ran before; the layout above it is what this snapshot is about.
        if (screen.name === "pages")
          await page.addStyleTag({
            content:
              'ul[aria-label="Recent pages"] { display: none !important; }',
          });
        await page.waitForTimeout(400);

        if (shot) await expect(page).toHaveScreenshot(
          `mobile-${screen.name}-${theme}.png`,
          {
            maxDiffPixels: 200,
            animations: "disabled",
            caret: "hide",
            stylePath: [HIDE_RECENT, DATES_HIDDEN],
            mask: [
              page.getByTestId("item-time"),
              page.getByTestId("storage-meter"),
              // The Pages home's Today card names the day.
              page.getByTestId("journal-card"),
            ],
          },
        );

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

        expect(await smallTargets(page)).toEqual([]);
      });
    }
  });
}
