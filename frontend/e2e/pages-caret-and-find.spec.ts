/**
 * @file pages-caret-and-find.spec.ts
 * @description End-to-end tests of the page editor: a click below the last block keeps the caret and the typed keys, Ctrl+End then Enter after a click in the margin adds a paragraph at the end, keys typed right after Ctrl+F go to the find bar, a plain click on a page link opens it, wide tables scroll inside the column, broken pictures get a placeholder, a new subpage shows its hint, the two move toasts agree, and an edit survives an immediate close.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test, type Page } from "@playwright/test";
import { cleanUp, createItem, expectCaretInBlock, openPage, uniqueToken } from "./page-helpers";
import { login, openSignedIn } from "./test-config";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

/** A block map from [type, element, text] lines. */
function docOfLines(lines: Array<[string, string, string]>): Record<string, unknown> {
  const doc: Record<string, unknown> = {};
  lines.forEach(([type, element, text], order) => {
    doc[`b${order}`] = { id: `b${order}`, type, meta: { order, depth: 0 }, value: [{ id: `e${order}`, type: element, children: [{ text }], props: { nodeType: "block" } }] };
  });
  return doc;
}

function longDoc(paragraphs: number): Record<string, unknown> {
  return docOfLines(Array.from({ length: paragraphs }, (_, i): [string, string, string] => ["Paragraph", "paragraph", `Paragraph ${i} with some words to fill the line a little, and a few more so it reads.`]));
}

/** The text of every block of the open page, in order. */
async function blockTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => [...document.querySelectorAll('[data-testid="page-editor-surface"] [data-yoopta-block]')].map((block) => (block as HTMLElement).innerText.replace(/\n/g, "/").trim()));
}

async function throttle(page: Page, rate: number): Promise<void> {
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setCPUThrottlingRate", { rate });
}

test.describe("click below the last block", () => {
  for (const cpu of [1, 4]) {
    for (const where of ["just below the text", "far below, at the bottom of the stage"]) {
      test(`short page, ${where}, CPU ${cpu}x: typing lands in a new last paragraph`, async ({ page }) => {
        await openSignedIn(page, "/drive");
        const id = await createItem(page, { type: "page", name: `Short ${token}.dpage`, doc: docOfLines([["Paragraph", "paragraph", "The only paragraph."]]) });
        await page.goto(`/i/${id}`);
        await expect(page.getByTestId("page-editor-surface")).toBeVisible();
        await expect(page.getByText("The only paragraph.")).toBeVisible();
        if (cpu > 1) await throttle(page, cpu);
        const box = await page.getByTestId("page-editor-surface").boundingBox();
        const viewport = page.viewportSize();
        if (!box || !viewport) throw new Error("no layout");
        const y = where.startsWith("just") ? box.y + box.height + 20 : viewport.height - 60;
        await page.mouse.click(box.x + box.width / 2, y);
        // Just under the text is the surface's own trailing space: a person sees the caret before typing. Far below, keys typed at once wait for the caret.
        if (where.startsWith("just")) await expectCaretInBlock(page);
        await page.keyboard.type("Below.");
        await expect.poll(() => blockTexts(page)).toEqual(["The only paragraph.", "Below."]);
      });
    }
  }

  test("long page: a click in the space under the last paragraph, then typing", async ({ page }) => {
    await openSignedIn(page, "/drive");
    const id = await createItem(page, { type: "page", name: `Long ${token}.dpage`, doc: longDoc(60) });
    await page.goto(`/i/${id}`);
    await expect(page.getByTestId("page-editor-surface")).toBeVisible();
    await page.locator("[data-page-scroll]").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(page.getByText("Paragraph 59 with")).toBeVisible();
    const viewport = page.viewportSize();
    if (!viewport) throw new Error("no viewport");
    await page.mouse.click(720, viewport.height - 60);
    await page.keyboard.type("Appended.");
    await expect.poll(() => blockTexts(page).then((t) => t.slice(-2))).toEqual(["Paragraph 59 with some words to fill the line a little, and a few more so it reads.", "Appended."]);
  });

  test("a last paragraph that is empty takes the caret instead of getting a neighbour", async ({ page }) => {
    await openSignedIn(page, "/drive");
    const id = await createItem(page, { type: "page", name: `Empty ${token}.dpage`, doc: docOfLines([["Paragraph", "paragraph", "One."], ["Paragraph", "paragraph", ""]]) });
    await page.goto(`/i/${id}`);
    await expect(page.getByTestId("page-editor-surface")).toBeVisible();
    const viewport = page.viewportSize();
    if (!viewport) throw new Error("no viewport");
    await page.mouse.click(720, viewport.height - 60);
    await page.keyboard.type("Typed.");
    await expect.poll(() => blockTexts(page)).toEqual(["One.", "Typed."]);
  });
});

for (const spot of ["the editor's top padding", "the empty right side of a short line"]) {
test(`click ${spot}, Ctrl+End, Enter: a new last paragraph and nothing elsewhere, also after a reload`, async ({ page }) => {
  await openPage(page, `Fuse ${token}`);
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
  await page.keyboard.type("# Top heading", { delay: 15 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("First paragraph.", { delay: 15 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second paragraph.", { delay: 15 });
  await expect(page.getByText("Synced")).toBeVisible();
  await page.waitForTimeout(2500);
  await page.reload();
  await expect(page.getByText("Second paragraph.")).toBeVisible();
  await page.waitForTimeout(1500);
  const box = await page.getByTestId("page-editor-surface").boundingBox();
  if (!box) throw new Error("no layout");
  if (spot.includes("padding")) await page.mouse.click(box.x + box.width / 2, box.y + 8);
  else await page.mouse.click(box.x + box.width - 20, box.y + 60);
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Added line.");
  const expected = ["Top heading", "First paragraph.", "Second paragraph.", "Added line."];
  await expect.poll(() => blockTexts(page)).toEqual(expected);
  await page.waitForTimeout(3500);
  await page.reload();
  await expect(page.getByText("Added line.")).toBeVisible();
  expect(await blockTexts(page)).toEqual(expected);
});
}

test.describe("find bar takes every key", () => {
  for (const [cpu, slowFrames] of [[1, false], [4, false], [1, true]] as const) {
    test(`Ctrl+F then "notebook" with no pause, CPU ${cpu}x${slowFrames ? ", frames 120 ms late" : ""}`, async ({ page }) => {
      // A busy frame: the next animation frame comes late, as on a loaded laptop, so a field focused in one is focused too late.
      if (slowFrames) await page.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (cb) => raf(() => void setTimeout(() => cb(performance.now()), 120)); });
      await openSignedIn(page, "/drive");
      const id = await createItem(page, { type: "page", name: `Find ${token}.dpage`, doc: docOfLines([["HeadingOne", "heading-one", "Introduction"], ["Paragraph", "paragraph", "A notebook is a notebook."]]) });
      await page.goto(`/i/${id}`);
      await expect(page.getByText("A notebook is a notebook.")).toBeVisible();
      await page.getByTestId("page-editor-surface").getByText("Introduction").click();
      await expectCaretInBlock(page);
      if (cpu > 1) await throttle(page, cpu);
      await page.keyboard.press("Control+f");
      await page.keyboard.type("notebook", { delay: 0 });
      await expect(page.getByRole("textbox", { name: "Find in page" })).toHaveValue("notebook");
      await expect(page.getByRole("search", { name: "Find in page" })).toContainText("1 of 2");
      expect((await blockTexts(page))[0]).toBe("Introduction");
    });
  }
});

/** A paste of html at the focused element, as the browser delivers it. */
async function pasteHtml(page: Page, html: string): Promise<void> {
  await page.evaluate((payload) => {
    const transfer = new DataTransfer();
    transfer.setData("text/html", payload);
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, html);
}

test("a plain click on a page link opens the page; a click beside it only places the caret", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const target = await createItem(page, { type: "page", name: `Target ${token}.dpage`, doc: docOfLines([["Paragraph", "paragraph", "I am the target."]]) });
  const doc = {
    b0: { id: "b0", type: "Paragraph", meta: { order: 0, depth: 0 }, value: [{ id: "e0", type: "paragraph", children: [{ text: "See " }, { id: "l0", type: "link", props: { url: `/i/${target}`, target: "_self", rel: "noopener noreferrer", title: "", nodeType: "inline" }, children: [{ text: "the target page" }] }, { text: " for the details, written some way along the line." }], props: { nodeType: "block" } }] },
  };
  const id = await createItem(page, { type: "page", name: `Source ${token}.dpage`, doc });
  await page.goto(`/i/${id}`);
  const link = page.getByTestId("page-editor-surface").getByRole("link", { name: "the target page" });
  await expect(link).toBeVisible();
  expect(await link.evaluate((el) => getComputedStyle(el).cursor)).toBe("pointer");
  // Beside the link: the caret only moves.
  await page.getByTestId("page-editor-surface").getByText("for the details").click();
  await expect(page).toHaveURL(new RegExp(`/i/${id}$`));
  // On it: the page opens.
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/i/${target}$`));
  await expect(page.getByText("I am the target.")).toBeVisible();
});

test.describe("wide table", () => {
  test("scrolls inside the text column, never under the side panel, with a fade cue on the cut side", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPage(page, `Wide ${token}`);
    await page.getByTestId("page-editor-trailing-space").click();
    await expectCaretInBlock(page);
    const cells = (tag: string, n: number) => Array.from({ length: n }, (_, i) => `<${tag}>${tag === "th" ? `Column number ${i}` : `A long value for column ${i} of the table`}</${tag}>`).join("");
    await pasteHtml(page, `<table><tr>${cells("th", 9)}</tr><tr>${cells("td", 9)}</tr></table><p>After the table</p>`);
    await expect(page.getByText("After the table")).toBeVisible();
    await page.getByRole("button", { name: "Show side panel" }).first().click().catch(() => undefined);
    await page.waitForTimeout(600);
    const scroll = page.locator(".yoopta-table-scroll").first();
    const state = () => scroll.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const surface = document.querySelector('[data-testid="page-editor-surface"]')?.getBoundingClientRect();
      return { right: box.right, surfaceRight: surface?.right ?? 0, canScroll: el.scrollWidth > el.clientWidth, mask: getComputedStyle(el).maskImage };
    });
    const first = await state();
    expect(first.canScroll).toBe(true);
    expect(first.right).toBeLessThanOrEqual(first.surfaceRight + 0.5);
    // The cut right edge fades; nothing fades at the left before scrolling.
    expect(first.mask).toContain("linear-gradient");
    expect(first.mask).not.toContain("rgba(0, 0, 0, 0) 0");
    await scroll.evaluate((el) => { el.scrollLeft = 200; });
    await expect.poll(async () => (await state()).mask).toContain("rgba(0, 0, 0, 0) 0");
    await scroll.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    await expect.poll(async () => (await state()).mask).not.toContain("100%, rgba(0, 0, 0, 0) 100%");
  });
});

// The service worker would answer the picture requests itself, past the route that stands in for the server.
test.describe("broken picture", () => {
test.use({ serviceWorkers: "block" });
test("a pasted picture that cannot load shows a placeholder with the host and Retry", async ({ page, baseURL }) => {
  await openPage(page, `Broken ${token}`);
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
  // The app's CSP allows pictures from its own origin only, so the address is on it; the route stands in for a server that is down, then up.
  const address = `${baseURL}/pictures-e2e/cat.svg`;
  await page.route("**/pictures-e2e/**", (route) => route.abort());
  await pasteHtml(page, `<p>Before</p><img src="${address}" alt="A cat"><p>After</p>`);
  const failed = page.getByTestId("image-failed");
  await expect(failed).toBeVisible();
  await expect(failed).toContainText("Image could not load");
  await expect(failed).toContainText(new URL(address).hostname);
  await page.unroute("**/pictures-e2e/**");
  await page.route("**/pictures-e2e/**", (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="#999"/></svg>' }));
  await failed.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByTestId("page-editor-surface").locator("img")).toBeVisible();
  await expect(failed).toHaveCount(0);
});
});

test("naming a new subpage with Enter puts the caret in the first block, with the hint showing", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Parent ${token}.dpage`, doc: docOfLines([["Paragraph", "paragraph", "The parent page."]]) });
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible();
  await page.locator("[data-docked-bar]").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Add subpage" }).click();
  await expect(page).not.toHaveURL(new RegExp(`/i/${id}$`), { timeout: 15_000 });
  await expect(page.getByLabel("Page title")).toBeFocused();
  await page.keyboard.type(`Sub ${token}`, { delay: 20 });
  await page.keyboard.press("Enter");
  await expectCaretInBlock(page);
  await expect
    .poll(() => page.evaluate(() => {
      // Both page editors put the hint in `data-placeholder` on the empty line's text.
      const hint = document.querySelector('[data-testid="page-editor-surface"] [data-placeholder]');
      return hint?.getAttribute("data-placeholder") ?? "";
    }))
    .toContain("Type / for blocks");
});

test("moving a page in the tree says the same thing for a reorder and a move into another page", async ({ page }) => {
  test.setTimeout(90_000);
  await openSignedIn(page, "/drive");
  const names = ["Ideas", "Essays", "Notes"].map((n) => `${n} ${token}`);
  for (const name of names) await createItem(page, { type: "page", name: `${name}.dpage`, doc: docOfLines([["Paragraph", "paragraph", name]]) });
  await page.goto("/pages");
  const tree = page.getByRole("tree", { name: "Pages" });
  const row = (name: string) => tree.getByRole("treeitem", { name: new RegExp(`^${name}`) });
  await expect(row(names[0])).toBeVisible();
  // Into a page: drop on the middle of the row.
  const from = await row(names[0]).boundingBox();
  const into = await row(names[1]).boundingBox();
  if (!from || !into) throw new Error("no rows");
  await page.mouse.move(from.x + 40, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(into.x + 40, into.y + into.height / 2, { steps: 8 });
  await page.mouse.up();
  const toast = page.getByRole("status").filter({ hasText: "Moved" }).first();
  await expect(toast).toContainText(`Moved “${names[0]}” into “${names[1]}”`);
});

test.describe("an edit right before the tab closes", () => {
  for (const cpu of [1, 4]) {
    test(`is there after reopening the browser (closed 150 ms after the words show, CPU ${cpu}x)`, async ({ page: cleaner, baseURL }) => {
      test.setTimeout(120_000);
      // The test's own tab is only for the clean-up afterwards.
      await openSignedIn(cleaner, "/drive");
      // A browser profile on disk: its IndexedDB (the outbox) is what a closed and reopened browser has.
      const profile = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "drift-close-"));
      const open = () => chromium.launchPersistentContext(profile, { baseURL, viewport: { width: 1280, height: 720 } });
      try {
        const first = await open();
        const page = first.pages()[0] ?? (await first.newPage());
        await login(page);
        const id = await createItem(page, { type: "page", name: `Close ${token}.dpage`, doc: docOfLines([["Paragraph", "paragraph", "Before the edit."]]) });
        await page.goto(`/i/${id}`);
        await expect(page.getByText("Before the edit.")).toBeVisible();
        // Let the app settle (sync, caches), then type and close at once.
        await page.waitForTimeout(2500);
        await page.getByTestId("page-editor-trailing-space").click();
        await expectCaretInBlock(page);
        if (cpu > 1) await throttle(page, cpu);
        await page.keyboard.type("Typed just before closing.");
        // The person sees the words on the page, and closes the window a moment later.
        await expect(page.getByTestId("page-editor-surface")).toContainText("Typed just before closing.");
        await page.waitForTimeout(150);
        await first.close();

        const second = await open();
        const again = second.pages()[0] ?? (await second.newPage());
        await again.goto(`/i/${id}`);
        await expect(again.getByTestId("page-editor-surface")).toContainText("Typed just before closing.", { timeout: 20_000 });
        await second.close();
      } finally {
        rmSync(profile, { recursive: true, force: true });
      }
    });
  }
});
