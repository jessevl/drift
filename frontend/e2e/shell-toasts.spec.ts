/**
 * @file shell-toasts.spec.ts
 * @description End-to-end checks of the toast stack, as the steps a person takes: after a resize on Today's timeline, "Move all to today" and a drag onto the timeline, the newest toast is at the top of the stack and first in the DOM, so Tab goes down the stack the way it reads, starting at the newest Undo; every one-line toast is 48 px tall, on the desktop and on a phone, and a phone toast's Undo and Dismiss stay 44 px.
 *
 * Each test names what it makes with a token of its own and removes it afterwards.
 */
import { devices, expect, test, type Page } from "@playwright/test";
import { dragTo } from "./drag-helpers";
import { cleanUp, uniqueToken } from "./page-helpers";
import { cleanUp as cleanUpTasks, createList, createTask, fullDayY, isoDay, openApp, synced } from "./tasks-helpers";
import { TIMEOUTS } from "./test-config";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  if (!page.url().startsWith("http")) return;
  await cleanUpTasks(page, token);
  await cleanUp(page, token);
});

/** The one-line height of a toast, desktop and phone. */
const TOAST_HEIGHT = 48;

/** Each toast in DOM order: its box, its words and how many lines its message takes. */
async function toastBoxes(page: Page) {
  return page.getByTestId("toast").evaluateAll((elements) =>
    elements.map((element) => {
      const box = element.getBoundingClientRect();
      const message = element.querySelector<HTMLElement>('[data-testid="toast-message"]');
      const lineHeight = message ? parseFloat(getComputedStyle(message).lineHeight) : 1;
      return { top: box.top, bottom: box.bottom, height: box.height, text: element.textContent ?? "", lines: message ? Math.round(message.getBoundingClientRect().height / lineHeight) : 0 };
    }),
  );
}

/** Waits until the Anytime list has stopped changing, so a drag does not start on a row that then shifts (as in tasks-agenda.spec.ts). */
async function anytimeSettled(page: Page) {
  let last = -1;
  await expect
    .poll(
      async () => {
        const count = await page.getByTestId("anytime-row").count();
        const same = count === last;
        last = count;
        return same && count > 0;
      },
      { intervals: [500], timeout: 15_000 },
    )
    .toBe(true);
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 960 } });

  test("three toasts from Today: the newest is on top, Tab starts at its Undo and goes down the stack, one-line toasts are one height", async ({ page }) => {
    // At 10:00 (as tasks-agenda.spec.ts pins it) a task dragged in from the list opens the rail to 08:00 to 18:00.
    const morning = new Date();
    morning.setHours(10, 0, 0, 0);
    await page.clock.setFixedTime(morning);
    await openApp(page, "/tasks/today", { agenda: true });
    const list = await createList(page, `E2E ${token} list`);
    await createTask(page, { list, title: `E2E ${token} drag`, dueDate: isoDay(0) });
    await createTask(page, { list, title: `E2E ${token} long`, dueDate: isoDay(0), dueTime: 600, durationMinutes: 30 });
    await createTask(page, { list, title: `E2E ${token} late`, dueDate: isoDay(-2) });
    await page.reload();
    await synced(page);
    const grid = page.getByTestId("agenda-grid");
    const block = grid.getByTestId("agenda-block").filter({ hasText: `E2E ${token} long` });
    await expect(block).toBeVisible({ timeout: TIMEOUTS.login });
    await expect(page.getByTestId("anytime-row").filter({ hasText: `E2E ${token} drag` })).toBeVisible();
    await anytimeSettled(page);

    const toasts = page.getByTestId("toast");
    // A resize from the keyboard, Move all to today, then a drag onto 11:00.
    await block.hover();
    await block.getByTestId("agenda-resize").focus();
    await page.keyboard.press("ArrowDown");
    await expect(toasts).toHaveCount(1);
    await page.getByRole("button", { name: "Move all to today" }).click();
    await expect(toasts).toHaveCount(2);
    await dragTo(page, page.getByTestId("anytime-row").filter({ hasText: `E2E ${token} drag` }), grid, { targetPosition: { x: 200, y: fullDayY(11 * 60) + 5 } });
    await expect(toasts).toHaveCount(3);

    const boxes = await toastBoxes(page);
    // The newest (the drag) is first in the DOM and at the top; each next one sits below it, nearer the bottom edge.
    expect(boxes[0]?.text).toContain(`E2E ${token} drag`);
    expect(boxes[1]?.text).toContain("to today");
    expect(boxes[2]?.text).toContain(`E2E ${token} long`);
    for (let index = 1; index < boxes.length; index++) expect(boxes[index]?.top ?? 0).toBeGreaterThanOrEqual(boxes[index - 1]?.bottom ?? Infinity);
    expect(960 - (boxes.at(-1)?.bottom ?? 0)).toBeLessThan(80);
    // One line each, and one height.
    for (const box of boxes) {
      expect(box.lines, box.text).toBe(1);
      expect(Math.round(box.height), box.text).toBe(TOAST_HEIGHT);
    }

    // Tab in from what precedes the stack: the newest toast's Undo first, then down the stack as it reads.
    await page.evaluate(() => {
      const stack = document.querySelector('[data-testid="toast"]')?.parentElement;
      if (!stack) return;
      const before = [...document.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input, textarea, select, [tabindex="0"]')].filter(
        (element) => !stack.contains(element) && element.compareDocumentPosition(stack) & Node.DOCUMENT_POSITION_FOLLOWING && element.getClientRects().length > 0,
      );
      before.at(-1)?.focus();
    });
    const order: string[] = [];
    for (let step = 0; step < 6; step++) {
      await page.keyboard.press("Tab");
      order.push(
        await page.evaluate(() => {
          const active = document.activeElement;
          const toast = active?.closest('[data-testid="toast"]');
          if (!toast || !active) return "outside";
          const index = [...document.querySelectorAll('[data-testid="toast"]')].indexOf(toast);
          return `${index} ${active.getAttribute("aria-label") ?? (active.textContent ?? "").replace(/\d+$/, "").trim()}`;
        }),
      );
    }
    expect(order).toEqual(["0 Undo", "0 Dismiss", "1 Undo", "1 Dismiss", "2 Undo", "2 Dismiss"]);
  });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: devices["Pixel 7"].userAgent });

  /** The phone has no sidebar to wait on: open a route and wait for the session and the sync. */
  async function openPhone(page: Page, path: string): Promise<void> {
    await page.goto(path);
    await page.waitForFunction(() => localStorage.getItem("drift-auth") !== null && localStorage.getItem("drift-workspace") !== null);
    await synced(page);
  }

  test("a one-line toast is 48 px tall, as on the desktop, with 44 px Undo and Dismiss", async ({ page }) => {
    await openPhone(page, "/tasks/inbox");
    const list = await createList(page, `E2E ${token} phone`);
    // A short title: on a 390 px phone the 44 px Undo and Dismiss leave about 190 px for the words.
    await createTask(page, { list, title: token });
    await page.goto(`/i/${list}`);
    await synced(page);
    await page.getByLabel(`Complete “${token}”`).tap();
    const toast = page.getByTestId("toast");
    await expect(toast).toBeVisible({ timeout: TIMEOUTS.navigation });
    const [box] = await toastBoxes(page);
    expect(box?.lines).toBe(1);
    expect(Math.round(box?.height ?? 0)).toBe(TOAST_HEIGHT);
    for (const name of ["Undo", "Dismiss"]) {
      const button = await toast.getByRole("button", { name }).boundingBox();
      expect(button?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });
});
