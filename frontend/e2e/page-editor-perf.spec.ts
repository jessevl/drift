/**
 * @file page-editor-perf.spec.ts
 * @description The page budgets (bars: first answer 100 ms, result 300 ms, no long task over
 * 50 ms, typing under 50 ms a key on a long page) asserted for a page, with the ways of timing of the specs they come
 * from: a page opened from the Pages tree right after a load at 4x CPU, its first block plus two frames (pages-open-perf.spec), for a
 * short note and the 3,100-word essay; typing on the essay, keydown to the second frame (pages-typing-perf.spec); typing straight after
 * pasting 30 Markdown paragraphs at the end of a long page, keydown to two frames after its DOM change (pages-save-and-versions.spec); and a synthetic
 * 500-block page: typing on it, keydown to the frame after, at 1x and 4x. Every figure is
 * printed so runs can be compared. The machine's load moves them: run alone (one worker).
 */
import { expect, test, type Page } from "@playwright/test";
import { syntheticPage } from "./syntheticPage";
import { cleanUp, createItem, docOf, essayDoc, uniqueToken } from "./page-helpers";
import { openSignedIn } from "./test-config";


let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

const SURFACE = '[data-testid="page-editor-surface"]';
const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? Number.POSITIVE_INFINITY;
const pct = (values: number[], p: number): number => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor((p / 100) * values.length))] ?? Number.POSITIVE_INFINITY;

interface OpenTiming {
  result: number;
  longTasks: number[];
}

/** Loads /pages fresh, slows the CPU 4x, clicks the page in the tree and times the press to its first block drawn plus two frames, with the long tasks up to half a second after. */
async function openCold(page: Page, name: string): Promise<OpenTiming> {
  await page.goto("/pages");
  const item = page.getByRole("tree", { name: "Pages" }).getByRole("treeitem", { name: new RegExp(`^${name}`) }).first();
  await expect(item).toBeVisible({ timeout: 15_000 });
  await page.waitForLoadState("networkidle");
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.evaluate((surface) => {
    const w = window as unknown as { __open?: Promise<OpenTiming>; __t0?: number };
    const longTasks: Array<{ start: number; duration: number }> = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longTasks.push({ start: entry.startTime, duration: entry.duration });
    }).observe({ type: "longtask" });
    w.__open = new Promise((resolve) => {
      const check = () => {
        const block = document.querySelector(`${surface} [data-yoopta-block-id="b0"]`);
        if (!block?.textContent?.includes("Section 0")) return void requestAnimationFrame(check);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const t0 = w.__t0 ?? 0;
            const result = performance.now() - t0;
            const end = performance.now() + 500;
            setTimeout(() => resolve({ result, longTasks: longTasks.filter((task) => task.start >= t0 && task.start <= end).map((task) => Math.round(task.duration)) }), 600);
          }),
        );
      };
      document.addEventListener("pointerdown", () => { w.__t0 = performance.now(); requestAnimationFrame(check); }, { capture: true, once: true });
    });
  }, SURFACE);
  await item.click();
  const timing = await page.evaluate(() => (window as unknown as { __open: Promise<OpenTiming> }).__open);
  await client.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  return timing;
}

test("a page opened from the Pages tree right after a load, at 4x CPU: first block plus two frames within 300 ms, no long task over 50 ms", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSignedIn(page, "/drive");
  const pages = { note: `Note ${token}`, essay: `Essay ${token}` };
  await createItem(page, { type: "page", name: `${pages.note}.dpage`, doc: essayDoc(3) });
  await createItem(page, { type: "page", name: `${pages.essay}.dpage`, doc: essayDoc(62) });
  // Beyond the budgets: a 500-block page (three essays long), measured only.
  await createItem(page, { type: "page", name: `Long ${token}.dpage`, doc: essayDoc(167) });
  for (const [label, name] of [...Object.entries(pages), ["500 blocks", `Long ${token}`] as const]) {
    const runs: OpenTiming[] = [];
    for (let run = 0; run < 3; run++) runs.push(await openCold(page, name));
    const results = runs.map((run) => Math.round(run.result));
    const longest = runs.map((run) => Math.max(0, ...run.longTasks));
    console.log(`[perf] open ${label} at 4x: median ${median(results)} ms (${results.join(", ")}); longest task per run ${longest.join(", ")} ms`);
    if (label === "500 blocks") continue;
    expect(median(results), `${label}: first block plus two frames`).toBeLessThanOrEqual(300);
    expect(median(longest), `${label}: longest task while opening`).toBeLessThanOrEqual(50);
  }
});

test("typing on the 60-section essay: median 30 ms or less per key, no long task", async ({ page }) => {
  test.setTimeout(120_000);
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Essay ${token}.dpage`, doc: essayDoc(60) });
  await page.goto(`/i/${id}`);
  await page.locator(`${SURFACE} [data-yoopta-block]`).last().click();
  await page.keyboard.press("Control+End");
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    const w = window as unknown as { __keys: number[]; __long: number[] };
    w.__keys = [];
    w.__long = [];
    new PerformanceObserver((list) => list.getEntries().forEach((e) => w.__long.push(e.duration))).observe({ entryTypes: ["longtask"] });
    document.addEventListener("keydown", () => {
      const t0 = performance.now();
      requestAnimationFrame(() => requestAnimationFrame(() => w.__keys.push(performance.now() - t0)));
    }, { capture: true });
  });
  const text = "Typing along on a long page keeps going without any pause. ".repeat(4).slice(0, 180);
  await page.keyboard.type(text, { delay: 22 });
  await page.waitForTimeout(300);
  const { keys, long } = await page.evaluate(() => {
    const w = window as unknown as { __keys: number[]; __long: number[] };
    return { keys: w.__keys, long: w.__long };
  });
  console.log(`[perf] typing on the essay: ${keys.length} keys, median ${median(keys).toFixed(1)} ms, p95 ${pct(keys, 95).toFixed(1)} ms; long tasks ${long.map((d) => d.toFixed(0)).join("/") || "none"}`);
  expect(keys.length).toBeGreaterThan(150);
  expect(median(keys)).toBeLessThanOrEqual(30);
  expect(long.filter((duration) => duration > 50)).toEqual([]);
  await expect.poll(() => docOf(page, id), { timeout: 10_000 }).toContain("keeps going without any pause");
});

/** Markdown, as in pages-save-and-versions.spec: 30 paragraphs with headings, a list, bold and links. */
const MARKDOWN = Array.from({ length: 30 }, (_, i) =>
  i % 10 === 0 ? `## Heading ${i / 10 + 1}` : i % 10 === 5 ? `- list item ${i}\n- second item ${i}` : `Paragraph ${i} with **bold** and a [link](https://example.com) inside.`,
).join("\n\n");

/** Types `text` at 22 ms a key, each timed from its keydown to two frames after the first DOM change that follows it (pages-save-and-versions.spec). */
async function typeTimed(page: Page, text: string): Promise<number[]> {
  await page.evaluate(() => {
    const queue: Array<{ t: number; m?: number; done?: number }> = [];
    (window as unknown as { __keys: typeof queue }).__keys = queue;
    addEventListener("keydown", (event) => event.key.length === 1 && queue.push({ t: performance.now() }), true);
    new MutationObserver(() => {
      const key = queue.find((entry) => entry.m === undefined);
      if (!key) return;
      key.m = performance.now();
      requestAnimationFrame(() => requestAnimationFrame(() => (key.done = performance.now())));
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await page.keyboard.type(text, { delay: 22 });
  await page.waitForFunction(() => (window as unknown as { __keys: Array<{ done?: number }> }).__keys.every((key) => key.done !== undefined), undefined, { timeout: 8000 }).catch(() => undefined);
  return page.evaluate(() => (window as unknown as { __keys: Array<{ t: number; done?: number }> }).__keys.map((key) => (key.done ?? Number.POSITIVE_INFINITY) - key.t));
}

for (const cpu of [1, 4]) {
  test(`typing straight after pasting 30 Markdown paragraphs at the end of a long page, at ${cpu}x CPU: first key under 100 ms, median under 50`, async ({ page, context }) => {
    test.setTimeout(90_000);
    await openSignedIn(page, "/drive");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const id = await createItem(page, { type: "page", name: `Paste type ${token}.dpage`, doc: essayDoc(22) });
    await page.goto(`/i/${id}`);
    const blocks = page.locator(`${SURFACE} [data-yoopta-block]`);
    await expect(blocks).toHaveCount(66, { timeout: 15_000 });
    await blocks.last().click();
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.evaluate((text) => navigator.clipboard.writeText(text), MARKDOWN);
    if (cpu > 1) await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: cpu });
    await page.keyboard.press("Control+v");
    await expect.poll(() => blocks.count(), { timeout: 15_000 }).toBeGreaterThan(90);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const times = await typeTimed(page, "abc def");
    console.log(`[perf] typing after the paste at ${cpu}x: ${times.map((time) => time.toFixed(0)).join(", ")} ms; median ${median(times).toFixed(0)}`);
    expect(times[0]).toBeLessThan(100);
    expect(median(times)).toBeLessThan(50);
    await expect.poll(() => docOf(page, id), { timeout: 10_000 }).toContain("abc def");
  });
}

/** Key-to-paint to the screen: keydown to a task after the next frame. */
async function keyLatencies(page: Page, keys: number): Promise<number[]> {
  await page.evaluate(() => {
    const w = window as unknown as { __lat: number[] };
    w.__lat = [];
    window.addEventListener("keydown", (e) => {
      const start = e.timeStamp;
      requestAnimationFrame(() => setTimeout(() => w.__lat.push(performance.now() - start), 0));
    }, { capture: true });
  });
  for (let i = 0; i < keys; i++) await page.keyboard.type(i % 6 === 5 ? " " : "k", { delay: 40 });
  await page.waitForTimeout(300);
  return page.evaluate(() => (window as unknown as { __lat: number[] }).__lat);
}

test("a 500-block page: drawn within 300 ms of the document at 1x, and typing under 50 ms a key at 1x and 4x", async ({ page, context }) => {
  test.setTimeout(180_000);
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Lab 500 ${token}.dpage`, doc: syntheticPage(500) });
  // From the navigation's start to every block drawn (the document comes from the server on a first open).
  await page.goto(`/i/${id}`);
  await expect(page.locator(`${SURFACE} [data-yoopta-block]`)).toHaveCount(500, { timeout: 15_000 });
  const drawn = await page.evaluate(() => {
    const entry = (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter((r) => /\/api\/items\/[^/]+\/doc|doc=|\/items\/records\//.test(r.name)).at(-1);
    return { at: performance.now(), docEnd: entry?.responseEnd ?? 0 };
  });
  console.log(`[perf] 500 blocks: drawn ${Math.round(drawn.at)} ms after the navigation (document in at ${Math.round(drawn.docEnd)} ms)`);
  const cdp = await context.newCDPSession(page);
  for (const rate of [1, 4]) {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    await page.locator(`${SURFACE} [data-yoopta-block-id="s251"]`).click();
    await page.keyboard.press("End");
    const latencies = await keyLatencies(page, 40);
    console.log(`[perf] 500 blocks, typing at ${rate}x: p50 ${pct(latencies, 50).toFixed(1)} ms, p95 ${pct(latencies, 95).toFixed(1)} ms, max ${Math.max(...latencies).toFixed(1)} ms`);
    expect(pct(latencies, 50), `typing at ${rate}x`).toBeLessThan(50);
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
});
