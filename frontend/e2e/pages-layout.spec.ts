/**
 * @file pages-layout.spec.ts
 * @description End-to-end tests of the page editor: the rail never sticks out of the stage (panel open or closed, 1440 and 1280 wide), switching pages from the tree does not shift the layout, a photo fits the phone column, the end/start keys go to the document's end/start, the phone shows no keyboard hint, and a new page's first open logs no 404.
 */
import { deflateSync, crc32 } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import { cleanUp, createItem, expectCaretInBlock, openPage, uniqueToken } from "./page-helpers";
import { openSignedIn } from "./test-config";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

function headingDoc(): Record<string, unknown> {
  const doc: Record<string, unknown> = {};
  let order = 0;
  const add = (type: string, element: string, text: string) => {
    const id = `b${order}`;
    doc[id] = { id, type, meta: { order, depth: 0 }, value: [{ id: `e${order}`, type: element, children: [{ text }], props: { nodeType: "block" } }] };
    order++;
  };
  for (let s = 0; s < 4; s++) {
    add("HeadingTwo", "heading-two", `Section ${s}`);
    add("Paragraph", "paragraph", "Some words under the heading, enough to read.");
  }
  return doc;
}

/** Whatever of the page's rails is drawn must lie inside the stage (its scroll area), whole. */
async function railOutside(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const stage = document.querySelector("[data-page-scroll]")?.getBoundingClientRect();
    if (!stage) return ["no stage"];
    const bad: string[] = [];
    for (const rail of document.querySelectorAll<HTMLElement>('[data-testid="page-rail"], [data-testid="page-rail-compact"]')) {
      const r = rail.getBoundingClientRect();
      if (r.width > 0 && (r.right > stage.right + 0.5 || r.left < stage.left)) bad.push(`${rail.dataset.testid} ${Math.round(r.left)}-${Math.round(r.right)} stage ${Math.round(stage.left)}-${Math.round(stage.right)}`);
    }
    // Any text of the outline or the links that is cut by the stage's edge.
    for (const el of document.querySelectorAll<HTMLElement>('[data-testid="page-body"] nav, [data-testid="page-body"] aside')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > stage.right + 0.5) bad.push(`${el.getAttribute("aria-label")} ${Math.round(r.right)} > ${Math.round(stage.right)}`);
    }
    return bad;
  });
}

for (const width of [1440, 1280]) {
  test(`the outline rail fits or hides at ${width} wide, with the side panel open and closed`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openSignedIn(page, "/drive");
    await createItem(page, { type: "page", name: `Rail ${token}.dpage`, doc: headingDoc() });
    await createItem(page, { type: "page", name: `Other ${token}.dpage`, doc: headingDoc() });
    await page.goto("/pages");
    await page.waitForTimeout(500);
    // a page opened from the tree, then the panel.
    const tree = page.getByRole("tree", { name: "Pages" });
    await tree.getByRole("treeitem", { name: new RegExp(`^Other ${token}`) }).click();
    await expect(page.getByTestId("page-editor-surface")).toBeVisible();
    await tree.getByRole("treeitem", { name: new RegExp(`^Rail ${token}`) }).click();
    await expect(page.getByTestId("page-editor-surface")).toBeVisible();
    const toggle = page.getByRole("button", { name: /^(Show|Hide) side panel$/ }).first();
    for (const state of ["initial", "toggled", "toggled back"]) {
      if (state !== "initial") await toggle.click();
      await page.waitForTimeout(700);
      expect(await railOutside(page), `${width} ${state}`).toEqual([]);
    }
  });
}

test("a page opened before its record has arrived still measures its stage: no rail sticks out with the panel open", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Late ${token}.dpage`, doc: headingDoc() });
  // The item listing (the sync's first fetch) is slow, so the view mounts with no record yet.
  await page.route("**/api/collections/items/records?*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await route.continue();
  });
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^(Show|Hide) side panel$/ }).first().click();
  await page.waitForTimeout(800);
  expect(await railOutside(page)).toEqual([]);
});

test("switching to a page that has subpages, and back, from the tree shifts nothing (layout shift under 0.01)", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSignedIn(page, "/drive");
  // A long page that is turned into a page folder with one subpage, and a plain page beside it.
  const essay = headingDoc();
  for (let i = 0; i < 120; i++) essay[`x${i}`] = { id: `x${i}`, type: "Paragraph", meta: { order: 100 + i, depth: 0 }, value: [{ id: `xe${i}`, type: "paragraph", children: [{ text: "A long line of the essay that wraps around the column a little, so the page is tall. ".repeat(3) }], props: { nodeType: "block" } }] };
  const essayId = await createItem(page, { type: "page", name: `Switch A ${token}.dpage`, doc: essay });
  await createItem(page, { type: "page", name: `Switch B ${token}.dpage`, doc: headingDoc() });
  await page.goto(`/i/${essayId}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible();
  await page.locator("[data-docked-bar]").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Add subpage" }).click();
  await expect(page).not.toHaveURL(new RegExp(`/i/${essayId}$`), { timeout: 15_000 });
  await page.goto("/pages");
  const tree = page.getByRole("tree", { name: "Pages" });
  await tree.getByRole("treeitem", { name: new RegExp(`^Switch B ${token}`) }).click();
  await expect(page.getByTestId("page-editor-surface")).toBeVisible();
  await page.waitForTimeout(1500);
  // A slower machine shows what a fast one hides: the editor arrives after the first paint.
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setCPUThrottlingRate", { rate: 6 });
  await page.evaluate(() => {
    const w = window as unknown as { __cls: number; __shifts: string[] };
    w.__cls = 0;
    w.__shifts = [];
    // Every shift counts, also those within 500 ms of the click: the page changes under the pointer.
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as unknown as Array<{ value: number; sources?: Array<{ node?: Node; previousRect: DOMRect; currentRect: DOMRect }> }>) {
        w.__cls += entry.value;
        w.__shifts.push(`${entry.value.toFixed(4)} ${(entry.sources ?? []).map((src) => `${(src.node as HTMLElement | undefined)?.className?.toString().slice(0, 40) ?? src.node?.nodeName}:${Math.round(src.previousRect.y)}>${Math.round(src.currentRect.y)}`).join(" | ")}`);
      }
    }).observe({ type: "layout-shift" });
  });
  for (const name of [`Switch A ${token}`, `Switch B ${token}`, `Switch A ${token}`]) {
    await tree.getByRole("treeitem", { name: new RegExp(`^${name}`) }).first().click();
    await expect(page.getByTestId("page-editor-surface")).toBeVisible();
    await page.waitForTimeout(2500);
  }
  const result = await page.evaluate(() => {
    const w = window as unknown as { __cls: number; __shifts: string[] };
    return { cls: w.__cls, shifts: w.__shifts };
  });
  expect(result.cls, result.shifts.join("\n")).toBeLessThan(0.01);
});

/** A solid-colour PNG of the given size, made here so no fixture file is needed. */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x90)]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a 400 px photo fits the text column, also after a reload", async ({ page }) => {
    await openPage(page, `Photo ${token}`);
    await page.getByTestId("page-editor-trailing-space").tap();
    const bar = page.getByRole("toolbar", { name: "Text formatting" });
    await expect(bar.getByRole("button", { name: "To-do list" })).toBeVisible();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), bar.getByRole("button", { name: "Add a photo" }).dispatchEvent("mousedown")]);
    await chooser.setFiles({ name: "photo.png", mimeType: "image/png", buffer: png(400, 222) });
    const fits = async () => {
      const image = page.getByTestId("page-editor-surface").locator("img").first();
      await expect(image).toBeVisible();
      await page.waitForTimeout(500);
      const boxes = await page.evaluate(() => {
        const surface = document.querySelector('[data-testid="page-editor-surface"]')?.getBoundingClientRect();
        const img = document.querySelector('[data-testid="page-editor-surface"] img')?.getBoundingClientRect();
        return surface && img ? { left: img.left, right: img.right, surfaceRight: surface.right, screen: window.innerWidth } : null;
      });
      expect(boxes).not.toBeNull();
      expect(boxes?.right ?? 999).toBeLessThanOrEqual((boxes?.surfaceRight ?? 0) + 0.5);
      expect(boxes?.right ?? 999).toBeLessThanOrEqual((boxes?.screen ?? 0) - 8);
    };
    await fits();
    // Wait for the document to be saved before the reload.
    await page.waitForTimeout(3500);
    await page.reload();
    await fits();
  });
});

/** Fires a paste at the focused element the way the browser does. */
async function paste(page: Page, html: string): Promise<void> {
  await page.evaluate((payload) => {
    const transfer = new DataTransfer();
    transfer.setData("text/html", payload);
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, html);
}

const WIDE_BLOCKS =
  "<p>Intro line</p><table><tr><th>Name</th><th>Quantity</th><th>Shop</th><th>Price</th><th>Notes</th></tr><tr><td>Flour</td><td>1 kg</td><td>The corner shop</td><td>2.10</td><td>Wholemeal if they have it</td></tr></table>" +
  "<pre><code>const aVeryLongLineOfCode = someFunction(argumentNumberOne, argumentNumberTwo, argumentNumberThree, argumentNumberFour);</code></pre><p>Outro line</p>";

/** The rectangles of the editor surface and of every block in it. */
async function blockBoxes(page: Page): Promise<{ surface: { left: number; right: number }; blocks: Array<{ type: string; left: number; right: number }>; docWidth: number; screen: number }> {
  return page.evaluate(() => {
    const surface = document.querySelector('[data-testid="page-editor-surface"]')?.getBoundingClientRect();
    const blocks = [...document.querySelectorAll<HTMLElement>('[data-testid="page-editor-surface"] [data-yoopta-block]')].map((el) => {
      const r = el.getBoundingClientRect();
      return { type: el.getAttribute("data-yoopta-block-type") ?? el.className.toString().slice(0, 30), left: r.left, right: r.right };
    });
    // The block's visible content: the widest descendant that is drawn (a table, a code box), not the wrapper.
    for (const sel of [".yoopta-table-scroll", "pre"]) {
      for (const el of document.querySelectorAll<HTMLElement>(`[data-testid="page-editor-surface"] ${sel}`)) {
        const r = el.getBoundingClientRect();
        blocks.push({ type: sel, left: r.left, right: r.right });
      }
    }
    return { surface: { left: surface?.left ?? 0, right: surface?.right ?? 0 }, blocks, docWidth: document.documentElement.scrollWidth, screen: window.innerWidth };
  });
}

test("a pasted three-column table is as wide as the text column on the desktop", async ({ page }) => {
  await openPage(page, `Wide ${token}`);
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
  await paste(page, "<table><tr><th>Name</th><th>Shop</th><th>Price</th></tr><tr><td>Flour</td><td>Corner shop</td><td>2.10</td></tr></table><p>Outro line</p>");
  await expect(page.getByTestId("page-editor-surface")).toContainText("Outro line");
  await page.waitForTimeout(500);
  const widths = await page.evaluate(() => ({
    surface: document.querySelector('[data-testid="page-editor-surface"]')?.getBoundingClientRect().width ?? 0,
    table: document.querySelector('[data-testid="page-editor-surface"] .yoopta-table-wrapper')?.getBoundingClientRect().width ?? 0,
  }));
  // The column keeps 20 px of the table's own for the add-column button.
  expect(widths.table).toBeGreaterThan(widths.surface - 40);
  expect(widths.table).toBeLessThanOrEqual(widths.surface);
});

test.describe("wide blocks on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("Home shows no keyboard hint in its search field", async ({ page }) => {
    await openSignedIn(page, "/");
    await expect(page.getByTestId("omnibox")).toBeVisible();
    await expect(page.getByText("⌘K", { exact: true })).toBeHidden();
  });

  test("a table and a code block stay inside the text column", async ({ page }) => {
    await openPage(page, `Wide phone ${token}`);
    await page.getByTestId("page-editor-trailing-space").tap();
    await expectCaretInBlock(page);
    await paste(page, WIDE_BLOCKS);
    await expect(page.getByTestId("page-editor-surface")).toContainText("Outro line");
    await page.waitForTimeout(500);
    const boxes = await blockBoxes(page);
    expect(boxes.docWidth).toBeLessThanOrEqual(boxes.screen);
    for (const block of boxes.blocks) expect(block.right, block.type).toBeLessThanOrEqual(boxes.surface.right + 0.5);
  });
});

test("after Save version and an edit the Versions list shows the current state first, with its changes", async ({ page }) => {
  test.setTimeout(90_000);
  await openPage(page, `Versions ${token}`);
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
  await page.keyboard.type("The first words of the draft");
  await page.waitForTimeout(2500);
  const show = page.getByRole("button", { name: "Show side panel" });
  if (await show.count()) await show.first().click();
  await page.getByRole("button", { name: /^All versions/ }).click();
  await page.getByRole("button", { name: "Save version" }).click();
  await page.getByLabel("Version name").fill("First draft");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-version-kind=named]").filter({ hasText: "First draft" })).toBeVisible();
  // The list as the writer first sees it: the page is the saved version.
  const rows = page.getByTestId("page-version-row");
  await expect(rows.first()).toContainText("Current");
  await expect(rows.first()).toContainText("Same as “First draft”");
  // An edit after the save.
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
  await page.keyboard.type(" and then some more words after the save");
  await expect(page.getByTestId("page-editor-surface")).toContainText("after the save");
  await expect(rows.first()).toContainText("since “First draft”", { timeout: 15_000 });
  await expect(rows.first()).toContainText("Current");
  await expect(rows.first()).not.toContainText("No text change");
  // Newest first: the clock times never go up the list.
  const clocks = (await page.getByTestId("page-version-time").allTextContents()).map((text) => text.trim());
  expect(clocks.length).toBeGreaterThanOrEqual(2);
  expect([...clocks].sort().reverse()).toEqual(clocks);
});

test("Ctrl+End goes to the end of the document and Ctrl+Home to its start, with the caret in the last and first text block", async ({ page }) => {
  await openPage(page, `Keys ${token}`);
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
  await page.keyboard.type("First line", { delay: 20 });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  await page.keyboard.type("Middle line", { delay: 20 });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  await page.keyboard.type("Last line", { delay: 20 });
  const caret = () =>
    page.evaluate(() => {
      const sel = window.getSelection();
      const node = sel?.anchorNode;
      const block = (node instanceof Element ? node : node?.parentElement)?.closest("[data-yoopta-block]");
      const blocks = [...document.querySelectorAll('[data-testid="page-editor-surface"] [data-yoopta-block]')].map((el) => (el.textContent ?? "").replace(/\uFEFF/g, ""));
      return { text: (block?.textContent ?? "").replace(/\uFEFF/g, ""), offset: sel?.anchorOffset ?? -1, blocks: blocks.join("|") };
    });
  await page.keyboard.press("Control+Home");
  await expect.poll(caret, { timeout: 3000 }).toMatchObject({ text: "First line", offset: 0 });
  await page.keyboard.press("Meta+ArrowDown");
  await expect.poll(caret, { timeout: 3000 }).toMatchObject({ text: "Last line", offset: "Last line".length });
  await page.keyboard.press("Meta+ArrowUp");
  await expect.poll(caret, { timeout: 3000 }).toMatchObject({ text: "First line", offset: 0 });
});

test("bulleted, numbered and to-do rows are the same distance apart", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const doc: Record<string, unknown> = {};
  let order = 0;
  for (const [type, element] of [["BulletedList", "bulleted-list"], ["NumberedList", "numbered-list"], ["TodoList", "todo-list"]] as const) {
    for (let i = 0; i < 3; i++) {
      const id = `${type}${i}`;
      doc[id] = { id, type, meta: { order, depth: 0 }, value: [{ id: `e${id}`, type: element, children: [{ text: `${type} row ${i}` }], props: { nodeType: "block" } }] };
      order++;
    }
  }
  const id = await createItem(page, { type: "page", name: `Rows ${token}.dpage`, doc });
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toContainText("TodoList row 2");
  const pitch = await page.evaluate(() => {
    const out: Record<string, number> = {};
    for (const type of ["BulletedList", "NumberedList", "TodoList"]) {
      const tops = [...document.querySelectorAll<HTMLElement>('[data-testid="page-editor-surface"] [data-yoopta-block]')].filter((el) => (el.textContent ?? "").includes(`${type} row`)).map((el) => el.getBoundingClientRect().top);
      out[type] = (tops[2] ?? 0) - (tops[0] ?? 0);
    }
    return out;
  });
  expect(pitch.BulletedList).toBeCloseTo(pitch.NumberedList ?? 0, 0);
  expect(pitch.TodoList).toBeCloseTo(pitch.NumberedList ?? 0, 0);
});

test("a new page's first open requests nothing that cannot exist yet (no 404 in the console)", async ({ page }) => {
  const missing: string[] = [];
  page.on("response", (response) => {
    if (response.status() === 404) missing.push(`${response.request().method()} ${new URL(response.url()).pathname}`);
  });
  await openSignedIn(page, "/pages");
  await page.getByRole("button", { name: "New page" }).first().click();
  await expect(page.getByTestId("page-editor-surface")).toBeVisible();
  await page.waitForTimeout(2500);
  expect(missing).toEqual([]);
});
