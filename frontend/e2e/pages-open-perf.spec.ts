/**
 * @file pages-open-perf.spec.ts
 * @description Opening a page from the Pages tree right after a fresh load ("cold"), at 4x CPU slowdown, timed as a person sees it: `performance.now()` stamped at the press, the result is the page's first block drawn in the editor plus two animation frames, median of 3. Long tasks from the press to half a second after the result are listed too (duration@start). Two pages: a short note and the 3,100-word essay. The numbers are printed so a run can be compared before and after; the target is 300 ms and no long task.
 */
import { expect, test, type Page } from "@playwright/test";
import { blockTextOf, cleanUp, createItem, essayDoc, uniqueToken } from "./page-helpers";
import { openSignedIn } from "./test-config";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

interface OpenTiming {
  result: number;
  longTasks: string[];
}

/** Loads /pages fresh, slows the CPU 4x, clicks the page in the tree and times the press to its first block drawn plus two frames. */
async function openCold(page: Page, name: string): Promise<OpenTiming> {
  await page.goto("/pages");
  const item = page.getByRole("tree", { name: "Pages" }).getByRole("treeitem", { name: new RegExp(`^${name}`) }).first();
  await expect(item).toBeVisible({ timeout: 15_000 });
  // The app settles after its load (sync, realtime) before the click, as a person reads the tree first.
  await page.waitForLoadState("networkidle");
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.evaluate((firstBlock) => {
    const w = window as unknown as { __open?: Promise<OpenTiming>; __t0?: number };
    const longTasks: Array<{ start: number; duration: number }> = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longTasks.push({ start: entry.startTime, duration: entry.duration });
    }).observe({ type: "longtask" });
    w.__open = new Promise((resolve) => {
      const check = () => {
        const block = document.querySelector(firstBlock);
        if (!block?.textContent?.includes("Section 0")) return void requestAnimationFrame(check);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const t0 = w.__t0 ?? 0;
            const result = performance.now() - t0;
            const end = performance.now() + 500;
            setTimeout(() => resolve({ result, longTasks: longTasks.filter((task) => task.start >= t0 && task.start <= end).map((task) => `${Math.round(task.duration)}@${Math.round(task.start - t0)}`) }), 600);
          }),
        );
      };
      document.addEventListener("pointerdown", () => { w.__t0 = performance.now(); requestAnimationFrame(check); }, { capture: true, once: true });
    });
  }, blockTextOf("b0"));
  await item.click();
  const timing = await page.evaluate(() => (window as unknown as { __open: Promise<OpenTiming> }).__open);
  await client.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  return timing;
}

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

test("a page opened from the tree right after load, at 4x CPU: short note and the 3,100-word essay", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSignedIn(page, "/drive");
  const pages = { note: `Note ${token}`, essay: `Essay ${token}` };
  await createItem(page, { type: "page", name: `${pages.note}.dpage`, doc: essayDoc(3) });
  await createItem(page, { type: "page", name: `${pages.essay}.dpage`, doc: essayDoc(62) });
  const report: string[] = [];
  for (const [label, name] of Object.entries(pages)) {
    const runs: OpenTiming[] = [];
    for (let run = 0; run < 3; run++) runs.push(await openCold(page, name));
    const results = runs.map((run) => Math.round(run.result));
    report.push(`${label}: result median ${median(results)} ms (${results.join(", ")}); long tasks ${runs.map((run) => `[${run.longTasks.join(" ")}]`).join(" ")}`);
  }
  console.log(report.join("\n"));
});
