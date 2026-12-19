/**
 * @file pages-actions-perf.spec.ts
 * @description Page-level actions on a fresh load ("cold") and again ("warm"): Add subpage, the Versions panel and Open today. Each action is timed in the page with performance marks (click to first visible, click to result, median of 3) and the budgets are: first visible 100 ms, result 300 ms. The numbers are printed so a run can be compared before and after.
 */
import { expect, test, type Page } from "@playwright/test";
import { cleanUp, openPage, uniqueToken } from "./page-helpers";
import { openSignedIn } from "./test-config";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await openSignedIn(page, "/drive");
  await cleanUp(page, token);
});

interface Timing {
  first: number;
  result: number;
  requests: string[];
}

/** Clicks the element found by `clickSelector` in the page and times until `firstSelector` and `resultSelector` (or a URL change) show. */
async function timeAction(page: Page, click: () => Promise<unknown>, firstSelector: string, resultSelector: string, startsOn: string): Promise<Timing> {
  const requests: string[] = [];
  const onRequest = (request: { url: () => string }) => requests.push(new URL(request.url()).pathname);
  page.on("request", onRequest);
  await page.evaluate(
    ({ firstSelector, resultSelector, startsOn }) => {
      const w = window as unknown as { __perf?: Promise<{ first: number; result: number }>; __t0?: number };
      w.__perf = new Promise((resolve) => {
        let first = -1;
        const check = () => {
          const t = performance.now();
          const here = location.pathname;
          if (first < 0 && document.querySelector(firstSelector)) first = t - (w.__t0 ?? t);
          const done = document.querySelector(resultSelector) && (startsOn === "" || here !== startsOn);
          if (first >= 0 && done) return resolve({ first, result: t - (w.__t0 ?? t) });
          requestAnimationFrame(check);
        };
        document.addEventListener("pointerdown", () => { w.__t0 = performance.now(); }, { capture: true, once: true });
        document.addEventListener("click", () => { w.__t0 ??= performance.now(); requestAnimationFrame(check); }, { capture: true, once: true });
      });
    },
    { firstSelector, resultSelector, startsOn },
  );
  await click();
  const timing = await page.evaluate(() =>
    Promise.race([
      (window as unknown as { __perf: Promise<{ first: number; result: number }> }).__perf,
      new Promise<{ first: number; result: number }>((resolve) => setTimeout(() => resolve({ first: -1, result: -1 }), 8000)),
    ]),
  );
  if (timing.first < 0) console.log(`TIMEOUT at ${await page.evaluate(() => location.pathname)}`);
  page.off("request", onRequest);
  return { ...timing, requests };
}

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

async function coldPage(page: Page, name: string): Promise<string> {
  const id = await openPage(page, name);
  // A fresh load: nothing the earlier actions fetched is kept in memory.
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible();
  await page.waitForTimeout(1500);
  return id;
}

test("cold and warm Add subpage, Versions panel and Open today", async ({ browser }) => {
  test.setTimeout(300_000);
  const report: Record<string, { first: number[]; result: number[] }> = {};
  const note = (key: string, timing: Timing) => {
    const entry = (report[key] ??= { first: [], result: [] });
    entry.first.push(timing.first);
    entry.result.push(timing.result);
    if (entry.first.length === 1) console.log(`${key} requests: ${timing.requests.filter((p) => !p.includes("realtime")).join(" ")}`);
  };
  /** A browser of its own: nothing the earlier runs fetched is cached. */
  const fresh = async (): Promise<Page> => (await browser.newContext()).newPage();
  /** A home server over wifi on a middling laptop: 2x slower CPU and 30 ms to every request, applied once the page has loaded. */
  const slow = async (page: Page): Promise<void> => {
    const client = await page.context().newCDPSession(page);
    await client.send("Emulation.setCPUThrottlingRate", { rate: 2 });
    await client.send("Network.enable");
    await client.send("Network.emulateNetworkConditions", { offline: false, latency: 30, downloadThroughput: -1, uploadThroughput: -1 });
  };

  for (let run = 0; run < 3; run++) {
    // Add subpage, cold.
    let page = await fresh();
    const id = await coldPage(page, `Perf sub ${run} ${token}`);
    await slow(page);
    await page.locator("[data-docked-bar]").getByRole("button", { name: "More", exact: true }).click();
    const item = page.getByRole("menuitem", { name: "Add subpage" });
    await expect(item).toBeVisible();
    note("add-subpage cold", await timeAction(page, () => item.click(), "[data-testid=page-editor-surface]", "[data-testid=page-editor-surface]", `/i/${id}`));
    // Add subpage, warm: from the new page, which is a page already.
    await page.waitForTimeout(800);
    await page.locator("[data-docked-bar]").getByRole("button", { name: "More", exact: true }).click();
    const again = page.getByRole("menuitem", { name: "Add subpage" });
    const here = new URL(page.url()).pathname;
    note("add-subpage warm", await timeAction(page, () => again.click(), "[data-testid=page-editor-surface]", "[data-testid=page-editor-surface]", here));
    await page.context().close();

    // Versions panel, cold: the Info panel is open, "All versions" is the click.
    page = await fresh();
    await coldPage(page, `Perf ver ${run} ${token}`);
    await slow(page);
    const show = page.getByRole("button", { name: "Show side panel" });
    if (await show.count()) await show.first().click();
    const all = page.getByRole("button", { name: /^All versions/ });
    await expect(all).toBeVisible();
    note("versions cold", await timeAction(page, () => all.click(), "[data-testid=info-versions]", "[data-testid=info-versions] li", ""));
    await page.context().close();
  }

  // Open today: the first visit of a fresh browser is cold, the next ones warm.
  for (let run = 0; run < 3; run++) {
    const page = await fresh();
    await openSignedIn(page, "/pages");
    await slow(page);
    for (let visit = 0; visit < 2; visit++) {
      const link = page.getByRole("link", { name: /(Open|Write) today/ }).first();
      await expect(link).toBeVisible({ timeout: 20_000 });
      await page.waitForTimeout(visit === 0 ? 1500 : 300);
      note(visit === 0 ? "open-today cold" : "open-today warm", await timeAction(page, () => link.click(), "body", "[data-testid=page-editor-surface]", "/pages"));
      await page.goto("/pages");
    }
    await page.context().close();
  }

  for (const [key, entry] of Object.entries(report)) {
    console.log(`PERF ${key}: first ${median(entry.first).toFixed(0)} ms, result ${median(entry.result).toFixed(0)} ms (n=${entry.first.length}; first ${entry.first.map((v) => v.toFixed(0)).join("/")}, result ${entry.result.map((v) => v.toFixed(0)).join("/")})`);
  }
});
