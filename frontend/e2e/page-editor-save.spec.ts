/**
 * @file page-editor-save.spec.ts
 * @description What a page keeps when it is left: a
 * 3,100-word essay left in its first frames (another address, the app's navigation, a reload, the tab closed; 1x and 4x CPU) is never
 * saved hollowed; a word or a line typed just before leaving is in the draft and the save; keys typed while the device's background
 * tasks are held are in the draft within moments.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { cleanUp, createItem, docOf, essayDoc, uniqueToken } from "./page-helpers";
import { openSignedIn } from "./test-config";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  if (!page.isClosed()) await cleanUp(page, token);
});

/** The blocks of the open page. */
const BLOCKS = '[data-testid="page-editor-surface"] [data-yoopta-block]';

/** The essay: 62 sections of a heading and two paragraphs, with a bulleted list of three items after every fourth section. */
function essayWithLists(): Record<string, unknown> {
  const doc: Record<string, unknown> = {};
  let order = 0;
  for (const block of Object.values(essayDoc(62)).sort((a, b) => a.meta.order - b.meta.order)) {
    doc[block.id] = { ...block, meta: { ...block.meta, order: order++ } };
    if (block.type === "Paragraph" && block.meta.order % 12 === 11) {
      for (let i = 0; i < 3; i++) {
        const id = `l${order}`;
        doc[id] = { id, type: "BulletedList", meta: { order: order++, depth: 0 }, value: [{ id: `e${id}`, type: "bulleted-list", children: [{ text: `a point worth listing number ${i} of the section` }], props: { nodeType: "block" } }] };
      }
    }
  }
  return doc;
}

/** Words of a stored document, and how many of its blocks have no text. */
function census(text: string): { words: number; empty: number } {
  const doc = JSON.parse(text) as Record<string, { meta?: { order?: number }; value?: unknown[] }> | null;
  let words = 0;
  let empty = 0;
  const leaves = (node: unknown): string => {
    if (!node || typeof node !== "object") return "";
    const record = node as { text?: unknown; children?: unknown[] };
    if (typeof record.text === "string") return record.text;
    return (record.children ?? []).map(leaves).join(" ");
  };
  for (const block of Object.values(doc ?? {})) {
    if (typeof block?.meta?.order !== "number") continue;
    const text = (block.value ?? []).map(leaves).join(" ").trim();
    if (!text) empty += 1;
    words += text.split(/\s+/).filter(Boolean).length;
  }
  return { words, empty };
}

/** The essay as stored, once nothing changes for a moment. */
async function settledCensus(page: Page, id: string): Promise<{ words: number; empty: number }> {
  let last = "";
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(250);
    const text = await docOf(page, id);
    if (text === last) break;
    last = text;
  }
  return census(last);
}

type Leave = { how: "address" | "app" | "reload"; frames?: number; ms?: number };

/** Leaves the page from inside the browser once its first blocks are drawn (see pages-leave-early.spec); the plan lives in sessionStorage for one load. */
async function armLeave(context: BrowserContext): Promise<void> {
  await context.addInitScript((selector) => {
    const raw = sessionStorage.getItem("e2e-leave");
    if (!raw) return;
    const plan = JSON.parse(raw) as { how: string; frames?: number; ms?: number };
    const leave = () => {
      sessionStorage.removeItem("e2e-leave");
      if (plan.how === "reload") location.reload();
      else if (plan.how === "app") {
        history.pushState({}, "", "/tasks/inbox");
        dispatchEvent(new PopStateEvent("popstate"));
      } else location.assign("/tasks/inbox");
    };
    const after = () => {
      if (plan.ms !== undefined) return void setTimeout(leave, plan.ms);
      let frames = plan.frames ?? 0;
      if (frames === 0) return leave();
      const tick = () => (--frames <= 0 ? leave() : requestAnimationFrame(tick));
      requestAnimationFrame(tick);
    };
    const observer = new MutationObserver(() => {
      if (document.querySelectorAll(selector).length > 2) {
        observer.disconnect();
        after();
      }
    });
    document.addEventListener("DOMContentLoaded", () => observer.observe(document.body, { childList: true, subtree: true }));
  }, BLOCKS);
}

async function openAndLeave(page: Page, id: string, plan: Leave): Promise<void> {
  await page.evaluate((value) => sessionStorage.setItem("e2e-leave", value), JSON.stringify(plan));
  let loads = 0;
  const count = (frame: { parentFrame: () => unknown }) => void (frame.parentFrame() === null && (loads += 1));
  page.on("framenavigated", count);
  await page.goto(`/i/${id}`, { waitUntil: "commit" });
  if (plan.how === "reload") await expect.poll(() => loads, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  else await page.waitForURL(/\/tasks\/inbox/, { timeout: 15_000 });
  page.off("framenavigated", count);
  await page.waitForLoadState("domcontentloaded");
  await expect(page.getByRole("navigation", { name: "Views" }).first()).toBeVisible({ timeout: 15_000 });
  if (plan.how !== "reload") await page.goto(`/i/${id}`);
  await expect(page.locator(BLOCKS).nth(100)).toBeAttached({ timeout: 15_000 });
}

/** Holds back the page's background-priority tasks for 5 s, as a busy page does (pages-save-and-versions.spec). */
async function slowBackgroundTasks(target: Page | BrowserContext): Promise<void> {
  await target.addInitScript(() => {
    type PostTask = (callback: () => unknown, options?: { priority?: string }) => Promise<unknown>;
    const scheduler = (window as unknown as { scheduler?: { postTask: PostTask } }).scheduler;
    if (!scheduler) return;
    const original = scheduler.postTask.bind(scheduler);
    scheduler.postTask = (callback, options) =>
      options?.priority === "background" ? new Promise((resolve) => setTimeout(() => resolve(original(callback, options)), 5000)) : original(callback, options);
  });
}

/** A 39-block page with the caret on a new last line, the word typed there and on screen. */
async function typeLastLine(page: Page, name: string, word: string): Promise<string> {
  const id = await createItem(page, { type: "page", name: `${name}.dpage`, doc: essayDoc(13) });
  await page.goto(`/i/${id}`);
  const surface = page.getByTestId("page-editor-surface");
  await expect(page.locator(BLOCKS)).toHaveCount(39, { timeout: 15_000 });
  await page.locator(BLOCKS).last().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type(word, { delay: 20 });
  await expect(surface.getByText(word)).toBeVisible();
  return id;
}

for (const cpu of [1, 4]) {
  test(`the essay left in its first frames is never saved hollowed, at ${cpu}x CPU (another address, the app's navigation, a reload)`, async ({ page, context }) => {
    test.setTimeout(240_000);
    await armLeave(context);
    await openSignedIn(page, "/drive");
    const id = await createItem(page, { type: "page", name: `Leave essay ${token}.dpage`, doc: essayWithLists() });
    const stored = census(await docOf(page, id));
    expect(stored.words).toBeGreaterThan(3000);
    if (cpu > 1) await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: cpu });
    const plans: Leave[] = [
      { how: "address", frames: 0 },
      { how: "address", frames: 1 },
      { how: "address", frames: 2 },
      { how: "address", frames: 5 },
      { how: "address", ms: 16 },
      { how: "app", frames: 0 },
      { how: "app", frames: 2 },
      { how: "reload", frames: 0 },
      { how: "reload", frames: 1 },
    ];
    for (const plan of plans) {
      await openAndLeave(page, id, plan);
      expect(await settledCensus(page, id), `left by ${plan.how} at ${plan.frames ?? 0} frames / ${plan.ms ?? 0} ms`).toEqual(stored);
    }
  });
}

test("the essay's tab closed in its first frame keeps every word, at 1x and 4x CPU", async ({ page, context }) => {
  test.setTimeout(120_000);
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Leave close ${token}.dpage`, doc: essayWithLists() });
  const stored = census(await docOf(page, id));
  for (const cpu of [1, 1, 1, 4, 4, 4]) {
    const tab = await context.newPage();
    if (cpu > 1) await (await context.newCDPSession(tab)).send("Emulation.setCPUThrottlingRate", { rate: cpu });
    await tab.goto(`/i/${id}`, { waitUntil: "commit" });
    await tab.waitForFunction((selector) => document.querySelectorAll(selector).length > 2, BLOCKS, { polling: "raf", timeout: 15_000 });
    await tab.close({ runBeforeUnload: true });
  }
  await page.goto(`/i/${id}`);
  await expect(page.locator(BLOCKS).nth(100)).toBeAttached({ timeout: 15_000 });
  expect(await settledCensus(page, id)).toEqual(stored);
});

test("a word typed in the essay's first line and the page left at once keeps the word and every other word", async ({ page }) => {
  test.setTimeout(90_000);
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Leave typed ${token}.dpage`, doc: essayWithLists() });
  const stored = census(await docOf(page, id));
  await page.goto(`/i/${id}`);
  const first = page.locator(BLOCKS).nth(1);
  await first.click();
  await page.keyboard.type(" Earlyword", { delay: 20 });
  await expect(first).toContainText("Earlyword");
  await page.goto("/tasks/inbox", { waitUntil: "commit" });
  await page.goto(`/i/${id}`);
  await expect(page.locator(BLOCKS).nth(100)).toBeAttached({ timeout: 15_000 });
  await expect.poll(() => docOf(page, id), { timeout: 10_000 }).toContain("Earlyword");
  expect(await settledCensus(page, id)).toEqual({ words: stored.words + 1, empty: stored.empty });
});

test("keys typed while the device's background tasks are held are in the draft within moments, and saved", async ({ page }) => {
  test.setTimeout(60_000);
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Held keys ${token}.dpage`, doc: essayDoc(2) });
  await page.goto(`/i/${id}`);
  const first = page.locator(BLOCKS).nth(1);
  await expect(first).toBeVisible();
  await page.evaluate(() => {
    const scheduler = (window as unknown as { scheduler?: { postTask: (task: () => unknown, options?: { priority?: string }) => Promise<unknown> } }).scheduler;
    if (!scheduler) throw new Error("no scheduler.postTask in this browser");
    const post = scheduler.postTask.bind(scheduler);
    scheduler.postTask = (task, options) => (options?.priority === "background" ? new Promise(() => undefined) : post(task, options));
  });
  await first.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Heldback words", { delay: 10 });
  await expect(first).toContainText("Heldback words");
  // A window closed now runs no handler: the draft, written within moments of the keys, is what the next open has.
  await expect.poll(() => page.evaluate((item) => localStorage.getItem(`drift-draft:doc:${item}`) ?? "", id), { timeout: 600, intervals: [25] }).toContain("Heldback words");
  await expect.poll(() => docOf(page, id), { timeout: 10_000 }).toContain("Heldback words");
});

test.describe("a line typed just before leaving is kept", () => {
  test("loading another address at once", async ({ page }) => {
    test.setTimeout(60_000);
    await slowBackgroundTasks(page);
    await openSignedIn(page, "/drive");
    const id = await typeLastLine(page, `Leave load ${token}`, "Lateline");
    await page.goto("/tasks/today", { waitUntil: "commit" });
    await page.goto(`/i/${id}`);
    await expect(page.getByTestId("page-editor-surface").getByText("Lateline")).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => docOf(page, id), { timeout: 10_000 }).toContain("Lateline");
  });

  test("closing the tab at once", async ({ page, context }) => {
    test.setTimeout(60_000);
    await slowBackgroundTasks(context);
    await openSignedIn(page, "/drive");
    const id = await typeLastLine(page, `Leave close ${token}`, "Closeline");
    await page.close({ runBeforeUnload: true });
    const next = await context.newPage();
    await next.goto(`/i/${id}`);
    await expect(next.getByTestId("page-editor-surface").getByText("Closeline")).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => docOf(next, id), { timeout: 10_000 }).toContain("Closeline");
    await cleanUp(next, token);
  });

  test("opening another page in the app at once", async ({ page }) => {
    test.setTimeout(60_000);
    await slowBackgroundTasks(page);
    await openSignedIn(page, "/drive");
    const otherId = await createItem(page, { type: "page", name: `Leave other ${token}.dpage` });
    const id = await typeLastLine(page, `Leave app ${token}`, "Appline");
    await page.evaluate((href) => {
      window.history.pushState({}, "", href);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, `/i/${otherId}`);
    await expect(page).toHaveURL(new RegExp(`/i/${otherId}`));
    await expect.poll(() => docOf(page, id), { timeout: 10_000 }).toContain("Appline");
    await page.goBack();
    await expect(page.getByTestId("page-editor-surface").getByText("Appline")).toBeVisible({ timeout: 10_000 });
  });
});
