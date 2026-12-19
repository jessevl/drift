/**
 * @file two-people.ts
 * @description Two people on one workspace for the task specs: a server of the test's own (the shared e2e backends refuse sign-ups), demo signed in on a phone-sized window, and Sam, a member of demo's workspace, who changes tasks through the API.
 * Used by: tasks-contrast-and-focus.spec.ts, tasks-phone-and-activity.spec.ts.
 */
import { devices, expect, type Browser, type Page } from "@playwright/test";
import { TEST_USER, login } from "./test-config";
import { startOwnServer } from "./own-server";
import { synced } from "./tasks-helpers";

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: devices["Pixel 7"].userAgent };

async function token(page: Page): Promise<string> {
  return page.evaluate(() => (JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as { token?: string }).token ?? "");
}

/** A server of its own with demo on a phone-sized window and Sam, a member of demo's workspace, who changes tasks through the API. */
export async function demoAndSam(browser: Browser) {
  const server = await startOwnServer();
  const demoContext = await browser.newContext({ baseURL: server.url, ...PHONE });
  const demo = await demoContext.newPage();
  await login(demo, TEST_USER);
  await synced(demo);
  const email = "sam@drift.example";
  const password = "drift-e2e-sam-1";
  const samContext = await browser.newContext({ baseURL: server.url });
  const sam = await samContext.newPage();
  const created = await sam.request.post("/api/collections/users/records", { data: { email, password, passwordConfirm: password, name: "Sam" } });
  expect(created.ok(), await created.text()).toBe(true);
  const samId = ((await created.json()) as { id: string }).id;
  const workspace = await demo.evaluate(() => (JSON.parse(localStorage.getItem("drift-workspace") ?? "{}") as { state?: { currentWorkspaceId?: string } }).state?.currentWorkspaceId ?? "");
  const added = await demo.request.post("/api/collections/workspace_members/records", { headers: { Authorization: await token(demo) }, data: { user: samId, workspace, role: "member" } });
  expect(added.ok(), await added.text()).toBe(true);
  const auth = await sam.request.post("/api/collections/users/auth-with-password", { data: { identity: email, password } });
  const samToken = ((await auth.json()) as { token: string }).token;
  return {
    demo,
    complete: async (id: string) => {
      const res = await sam.request.patch(`/api/collections/tasks/records/${id}`, { headers: { Authorization: samToken }, data: { completed: true, completedAt: new Date().toISOString() } });
      expect(res.ok(), await res.text()).toBe(true);
    },
    stop: async () => {
      await server.stop();
      await demoContext.close().catch(() => undefined);
      await samContext.close().catch(() => undefined);
    },
  };
}
