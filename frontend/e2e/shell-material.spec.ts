/**
 * @file shell-material.spec.ts
 * @description End-to-end checks of the floating material: the phone tab bar, the phone header and the task sheet's footer in both themes, and the desktop docked bar and both selection pills, share one fill (93% paper) and one blur (32 px), opaque enough that the bar's labels (ink-2, coral ink) keep 4.5:1 even over solid ink.
 *
 * Each test names what it makes with a token of its own and removes it afterwards.
 */
import { devices, expect, test, type Locator, type Page } from "@playwright/test";
import { cleanUp, createItem, uniqueToken } from "./page-helpers";
import { cleanUp as cleanUpTasks, createList, createTask, synced } from "./tasks-helpers";
import { TIMEOUTS, openSignedIn } from "./test-config";

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  if (!page.url().startsWith("http")) return;
  await cleanUpTasks(page, `E2E ${token}`);
  await cleanUp(page, token);
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 960 } });

  test("the docked bar and both selection pills are on the floating material", async ({ page }) => {
    await openSignedIn(page, "/drive");
    await createItem(page, { type: "folder", name: `E2E One ${token}` });
    await createItem(page, { type: "folder", name: `E2E Two ${token}` });
    await page.goto("/drive");
    await expectMaterial(page.locator("[data-docked-bar]").first());
    await page.getByRole("row", { name: new RegExp(`E2E One ${token}`) }).click();
    await page.getByRole("row", { name: new RegExp(`E2E Two ${token}`) }).click({ modifiers: ["ControlOrMeta"] });
    await expectMaterial(page.getByTestId("selection-pill"));

    const list = await createList(page, `E2E ${token} pill`);
    await createTask(page, { list, title: `E2E ${token} a` });
    await createTask(page, { list, title: `E2E ${token} b` });
    await page.goto(`/i/${list}`);
    await expect(page.getByTestId("task-row").filter({ hasText: `E2E ${token} b` })).toBeVisible({ timeout: TIMEOUTS.login });
    await page.keyboard.press("j");
    await page.keyboard.press("Shift+ArrowDown");
    await expectMaterial(page.getByTestId("task-selection-pill"));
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

  for (const scheme of ["light", "dark"] as const) {
    test(`${scheme}: the tab bar, the header and the task sheet's footer are on the floating material`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await openPhone(page, "/tasks/inbox");
      await expect(page.locator("html")).toHaveClass(scheme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);
      const list = await createList(page, `E2E ${token} sheet`);
      await createTask(page, { list, title: `E2E ${token} sheet task` });
      await page.goto(`/i/${list}`);
      await synced(page);
      await expectMaterial(page.locator(".fr-tabs"), page.locator(".fr-tabs").getByText("Pages", { exact: true }));
      await expectMaterial(page.locator(".fr-phead").first());
      await page.getByRole("button", { name: `E2E ${token} sheet task` }).tap();
      const footer = page.getByTestId("task-detail").locator(".float-bar").last();
      await expect(footer).toBeVisible({ timeout: TIMEOUTS.navigation });
      await expectMaterial(footer, footer.getByRole("button", { name: /Delete/ }));
    });
  }
});

/**
 * The floating material: a paper fill of at least 93% with a 32 px blur. Then a label on it keeps 4.5:1 even if what
 * passes under is solid ink (the worst case: dense text no blur could spread), the bar's ink composited at the rest.
 */
async function expectMaterial(surface: Locator, label?: Locator): Promise<void> {
  await expect(surface).toBeVisible({ timeout: TIMEOUTS.navigation });
  const style = await surface.evaluate((element) => {
    const computed = getComputedStyle(element);
    const root = getComputedStyle(document.documentElement);
    return { background: computed.backgroundColor, filter: computed.backdropFilter, ink: root.getPropertyValue("--ink").trim() };
  });
  const channels = (style.background.match(/[\d.]+/g) ?? []).map(Number);
  const srgb = style.background.startsWith("color(");
  const fill = channels.slice(0, 3).map((value) => (srgb ? value * 255 : value));
  const alpha = channels[3] ?? 1;
  expect(alpha, style.background).toBeGreaterThanOrEqual(0.93 - 1e-3);
  expect(Number(/blur\(([\d.]+)px\)/.exec(style.filter)?.[1] ?? 0), style.filter).toBeGreaterThanOrEqual(32);
  if (!label) return;
  const ink = hex(style.ink);
  const worst = fill.map((value, index) => alpha * value + (1 - alpha) * (ink[index] ?? 0));
  const text = (await label.evaluate((element) => getComputedStyle(element).color).then((color) => color.match(/[\d.]+/g) ?? [])).slice(0, 3).map(Number);
  expect(contrast(text, worst)).toBeGreaterThanOrEqual(4.5);
}

function hex(value: string): number[] {
  const digits = value.replace("#", "");
  const full = digits.length === 3 ? [...digits].map((digit) => digit + digit).join("") : digits;
  return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16));
}

function luminance([r = 0, g = 0, b = 0]: number[]): number {
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrast(a: number[], b: number[]): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}
