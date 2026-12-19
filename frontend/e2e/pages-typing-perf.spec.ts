/**
 * @file pages-typing-perf.spec.ts
 * @description Typing on a long page (a 3,000-word essay): 180 keys at 22 ms. Each key is timed from its keydown to the second frame after it (the target: median 30 ms or less, no long task over 50 ms). With PW_PROFILE=<file> the run also writes a CPU profile for finding what each key costs.
 */
import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { cleanUp, createItem, expectCaretInBlock, uniqueToken } from "./page-helpers";
import { openSignedIn } from "./test-config";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

/** A block map with `sections` headings, each followed by two paragraphs of 25 words (about 3,000 words for 60 sections). */
function essay(sections: number): Record<string, unknown> {
  const doc: Record<string, unknown> = {};
  let order = 0;
  const add = (type: string, element: string, text: string) => {
    const id = `b${order}`;
    doc[id] = { id, type, meta: { order, depth: 0 }, value: [{ id: `e${order}`, type: element, children: [{ text }], props: { nodeType: "block" } }] };
    order++;
  };
  const words = "the quiet harbour keeps small boats and slow mornings while gulls argue over crusts and the tide forgets nothing at all".split(" ");
  for (let s = 0; s < sections; s++) {
    add("HeadingTwo", "heading-two", `Section ${s}`);
    for (let p = 0; p < 2; p++) add("Paragraph", "paragraph", Array.from({ length: 25 }, (_, i) => words[(i + s + p) % words.length]).join(" "));
  }
  return doc;
}

test("typing on a long page: median 30 ms or less per key, no long task", async ({ page }) => {
  test.setTimeout(120_000);
  await openSignedIn(page, "/drive");
  const id = await createItem(page, { type: "page", name: `Essay ${token}.dpage`, doc: essay(Number(process.env.ESSAY_SECTIONS ?? 60)) });
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible();
  await page.getByTestId("page-editor-trailing-space").click();
  await expectCaretInBlock(page);
  await page.keyboard.press("Control+End");
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    const w = window as unknown as { __keys: number[]; __long: number[] };
    w.__keys = [];
    w.__long = [];
    new PerformanceObserver((list) => list.getEntries().forEach((e) => w.__long.push(e.duration))).observe({ entryTypes: ["longtask"] });
    document.addEventListener(
      "keydown",
      () => {
        const t0 = performance.now();
        requestAnimationFrame(() => requestAnimationFrame(() => w.__keys.push(performance.now() - t0)));
      },
      { capture: true },
    );
  });
  const client = await page.context().newCDPSession(page);
  if (process.env.PW_PROFILE) {
    await client.send("Profiler.enable");
    await client.send("Profiler.setSamplingInterval", { interval: 200 });
    await client.send("Profiler.start");
  }
  const text = "Typing along on a long page keeps going without any pause. ".repeat(4).slice(0, 180);
  await page.keyboard.type(text, { delay: 22 });
  if (process.env.PW_PROFILE) {
    const { profile } = await client.send("Profiler.stop");
    writeFileSync(process.env.PW_PROFILE, JSON.stringify(profile));
  }
  await page.waitForTimeout(300);
  const { keys, long } = await page.evaluate(() => {
    const w = window as unknown as { __keys: number[]; __long: number[] };
    return { keys: w.__keys, long: w.__long };
  });
  const sorted = [...keys].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  console.log(`TYPING keys ${keys.length}: median ${median.toFixed(1)} ms, p95 ${p95.toFixed(1)}, max ${(sorted[sorted.length - 1] ?? 0).toFixed(1)}; long tasks ${long.length} ${long.map((d) => d.toFixed(0)).join("/")}`);
  expect(keys.length).toBeGreaterThan(150);
  expect(median).toBeLessThanOrEqual(30);
  expect(long.filter((d) => d > 50)).toEqual([]);
});
