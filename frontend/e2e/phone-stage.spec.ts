/**
 * @file phone-stage.spec.ts
 * @description The Tasks and Pages views on the phone stage (390 x 844): at the top the content rests clear of the floating chrome, while scrolling it passes under the chrome (the scroll container reaches under it), and at the end the last row rests clear of the tab bar. Measured with getBoundingClientRect, not estimated.
 *
 * Each test makes its own "E2E-PSG ..." lists, tasks and pages and removes them when it is done.
 */
import { devices, expect, test, type Page } from "@playwright/test";
import { TIMEOUTS } from "./test-config";
import { cleanUp as cleanTasks, createList, createTask, isoDay, synced } from "./tasks-helpers";
import { cleanUp as cleanPages, createItem, uniqueToken } from "./page-helpers";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: devices["Pixel 7"].userAgent });

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  if (!page.url().startsWith("http")) return;
  await cleanTasks(page, "E2E-PSG ");
  await cleanPages(page, token);
});

async function openPhone(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
  await page.waitForFunction(() => Boolean(document.querySelector("nav[aria-label=Views]")), undefined, { timeout: TIMEOUTS.login });
}

interface Edges {
  /** The live bottom of the floating chrome (`--stage-pin`). */
  pin: number;
  /** Top of the tab bar. */
  tabTop: number;
  /** Top of the scroll container: above `pin` when content can pass under the chrome. */
  scrollerTop: number;
  scrollTop: number;
  max: number;
  /** Highest top and lowest bottom among the content's visible leaf elements. */
  firstTop: number;
  lastBottom: number;
  /** A leaf in the strip the chrome covers (partly in the viewport, starting above the pin). */
  underChrome: boolean;
}

/** Finds the stage's scroll container (the tallest overflowing one), scrolls it to `to` and reads the edges. */
async function edgesAt(page: Page, to: "top" | "middle" | "end"): Promise<Edges> {
  // The end of a long list grows as its rows lay out: scroll again until it stops moving.
  for (let round = 0; round < (to === "end" ? 6 : 1); round++) {
    await page.evaluate((target) => {
      const main = document.querySelector("main#main");
      let best: HTMLElement | null = null;
      for (const el of main?.querySelectorAll<HTMLElement>("*") ?? []) {
        const overflow = getComputedStyle(el).overflowY;
        if ((overflow === "auto" || overflow === "scroll") && el.scrollHeight > el.clientHeight + 2 && el.clientHeight > 250 && (!best || el.clientHeight > best.clientHeight)) best = el;
      }
      if (!best) throw new Error("no scroll container");
      (window as unknown as { __sc: HTMLElement }).__sc = best;
      best.style.scrollBehavior = "auto";
      const max = best.scrollHeight - best.clientHeight;
      best.scrollTop = target === "top" ? 0 : target === "middle" ? max / 2 : max;
    }, to);
    await page.waitForTimeout(350);
  }
  return page.evaluate(() => {
    const sc = (window as unknown as { __sc: HTMLElement }).__sc;
    const main = document.querySelector("main#main") as HTMLElement;
    const pin = Number.parseFloat(getComputedStyle(main).getPropertyValue("--stage-pin")) || 0;
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width >= 4 && r.height >= 4;
    };
    // What the eye reads: elements with text of their own, pictures and fields (not hidden labels or empty boxes).
    const leaves = [...sc.querySelectorAll("*")].filter((el) => el.children.length === 0 && visible(el) && (el.textContent?.trim() || /^(IMG|SVG|CANVAS|TEXTAREA|INPUT)$/i.test(el.tagName)) && !el.closest("[aria-hidden=true]") && !el.closest(".float-bar") && !el.closest("[data-testid=scroll-edge]"));
    const rects = leaves.map((el) => el.getBoundingClientRect());
    // The foot counts every drawn box, text or not (the timeline's hours are decoration).
    const drawn = [...sc.querySelectorAll("*")].filter((el) => el.children.length === 0 && visible(el) && !el.closest(".float-bar") && !el.closest("[data-testid=scroll-edge]")).map((el) => el.getBoundingClientRect());
    // Any box of ordinary size (a card, a row) that reaches into the strip the chrome covers.
    const boxes = [...sc.querySelectorAll("*")].map((el) => el.getBoundingClientRect()).filter((r) => r.height >= 20 && r.height < 700 && r.width >= 100);
    return {
      pin,
      tabTop: (document.querySelector("nav[aria-label=Views]") as HTMLElement).getBoundingClientRect().top,
      scrollerTop: sc.getBoundingClientRect().top,
      scrollTop: sc.scrollTop,
      max: sc.scrollHeight - sc.clientHeight,
      firstTop: Math.min(...rects.map((r) => r.top)),
      lastBottom: Math.max(...drawn.map((r) => r.bottom)),
      underChrome: boxes.some((r) => r.top < pin - 4 && r.bottom > 4),
    };
  });
}

/** The three rules every scrolling phone view keeps. */
async function expectStageEdges(page: Page, options: { tight?: boolean } = { tight: true }): Promise<void> {
  const top = await edgesAt(page, "top");
  expect(top.pin, "the chrome has a measured bottom").toBeGreaterThan(40);
  // At rest nothing is hidden under the header (or the switch).
  expect(top.firstTop).toBeGreaterThanOrEqual(top.pin - 0.5);
  // The container itself runs under the chrome: content is not cut flat at the pin.
  expect(top.scrollerTop).toBeLessThan(top.pin - 20);
  expect(top.max).toBeGreaterThan(300);
  const middle = await edgesAt(page, "middle");
  expect(middle.underChrome, "content passes under the chrome").toBe(true);
  const end = await edgesAt(page, "end");
  expect(end.scrollTop).toBeGreaterThanOrEqual(end.max - 1);
  // The last row ends clear of the tab bar, and not a screen above it (no doubled padding).
  expect(end.lastBottom).toBeLessThanOrEqual(end.tabTop - 4);
  if (options.tight) expect(end.lastBottom).toBeGreaterThan(end.tabTop - 160);
}

test("Today: rests clear of the header, passes under it, the end clears the tab bar", async ({ page }) => {
  await openPhone(page, "/tasks/inbox");
  await synced(page);
  const list = await createList(page, "E2E-PSG Today");
  for (let i = 0; i < 24; i++) await createTask(page, { list, title: `E2E-PSG today ${String(i).padStart(2, "0")}`, dueDate: isoDay(0) });
  await page.goto("/tasks/today");
  await synced(page);
  const heading = page.getByRole("heading", { name: "To do" });
  await expect(heading).toBeVisible({ timeout: TIMEOUTS.login });
  // The phone shows five To do rows until "Show N more": open the long list this test scrolls through.
  await page.getByRole("button", { name: /^Show \d+ more$/ }).click();
  await expect(page.getByTestId("anytime-row").nth(23)).toBeAttached();
  await expectStageEdges(page);
});

test("a task list (list and board, from the header's More menu): rests clear of the header, passes under, the end clears the tab bar", async ({ page }) => {
  await openPhone(page, "/tasks/inbox");
  await synced(page);
  const list = await createList(page, "E2E-PSG List");
  for (let i = 0; i < 30; i++) await createTask(page, { list, title: `E2E-PSG row ${String(i).padStart(2, "0")}` });
  await page.goto(`/i/${list}`);
  await synced(page);
  await expect(page.getByTestId("task-row").first()).toBeVisible({ timeout: TIMEOUTS.login });
  // The phone has no bar: List and Board are in the header's More menu.
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menu", { name: "More" }).getByRole("menuitemradio", { name: "List", exact: true }).click();
  await expectStageEdges(page);
  // The header is the chrome: the pin is below it.
  const headerBottom = await page.getByRole("button", { name: "More", exact: true }).evaluate((el) => el.getBoundingClientRect().bottom);
  expect((await edgesAt(page, "top")).pin).toBeGreaterThanOrEqual(headerBottom - 1);
  // Board: nothing is hidden under the chrome at rest and the columns end clear of the tab bar.
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menu", { name: "More" }).getByRole("menuitemradio", { name: "Board", exact: true }).click();
  await expect(page.getByTestId("board-column").first()).toBeVisible();
  await page.waitForTimeout(500);
  const board = await edgesAt(page, "top");
  expect(board.firstTop).toBeGreaterThanOrEqual(board.pin - 0.5);
  const boardEnd = await edgesAt(page, "end");
  expect(boardEnd.lastBottom).toBeLessThanOrEqual(boardEnd.tabTop - 4);
});

test("the task sheet keeps Delete and Next in view at rest", async ({ page }) => {
  await openPhone(page, "/tasks/inbox");
  await synced(page);
  const list = await createList(page, "E2E-PSG Sheet");
  await createTask(page, { list, title: "E2E-PSG sheet task " + "with a rather long title ".repeat(6), description: "d ".repeat(60) });
  await page.goto(`/i/${list}`);
  await synced(page);
  await page.getByTestId("task-row").first().click();
  const del = page.getByRole("button", { name: "Delete", exact: true });
  await expect(del).toBeVisible({ timeout: TIMEOUTS.navigation });
  await page.waitForTimeout(500);
  const box = await del.boundingBox();
  expect(box).not.toBeNull();
  expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThanOrEqual(844);
});

test("Pages home: the cards rest clear of the header, pass under it and the end clears the tab bar", async ({ page }) => {
  await openPhone(page, "/pages");
  for (let i = 0; i < 12; i++) await createItem(page, { type: "page", name: `E2E-PSG Home ${i} ${token}.dpage` });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Recent" })).toBeVisible({ timeout: TIMEOUTS.login });
  await expectStageEdges(page);
});

test("a long page: the title rests clear of the header, the text passes under it, the end clears the tab bar", async ({ page }) => {
  await openPhone(page, "/pages");
  const blocks: Record<string, unknown> = {};
  for (let i = 0; i < 70; i++) {
    const id = `b${i}`;
    blocks[id] = { id, type: "Paragraph", meta: { order: i, depth: 0 }, value: [{ id: `p${i}`, type: "paragraph", children: [{ text: `Paragraph ${i}. The slow web is a calmer place to write, read and think, and it is worth the wait.` }], props: { nodeType: "block" } }] };
  }
  const id = await createItem(page, { type: "page", name: `E2E-PSG Long ${token}.dpage`, doc: blocks });
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("page-editor-surface")).toBeVisible({ timeout: TIMEOUTS.navigation });
  // A page keeps its own empty tail below the last line, so only the lower clearance is asserted.
  await expectStageEdges(page, { tight: false });
});
