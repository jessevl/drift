/**
 * @file auth.spec.ts
 * @description End-to-end tests of signing in and out, the session-expired prompt, and switching workspaces, against the real backend.
 * Ported from planneer@a73f6b2:frontend/e2e/auth.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";
import {
  TEST_USER,
  TIMEOUTS,
  login,
  openSettingsPage,
  openSettingsSection,
  openSignedIn,
} from "./test-config";

const SIGNED_OUT = { cookies: [], origins: [] };

/** The rail's account button: its menu lists the workspaces (the open one is aria-current) and New workspace. */
const account = (page: Page) => page.getByRole("button", { name: /^Account \(/ });
const workspaceButton = (page: Page, name: RegExp) => page.getByRole("list", { name: "Workspaces" }).getByRole("button", { name });

/** Opens the account menu, checks which workspace is open and closes the menu again. */
async function expectOpenWorkspace(page: Page, name: RegExp, timeout?: number): Promise<void> {
  await account(page).click({ timeout });
  await expect(workspaceButton(page, name)).toHaveAttribute("aria-current", "true", { timeout });
  await page.keyboard.press("Escape");
}

test.describe("Authentication", () => {
  test.use({ storageState: SIGNED_OUT });

  test("shows the sign-in screen on an unauthenticated visit", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: /welcome back/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^sign in$/i }),
    ).toBeDisabled();
  });

  test("names the server and its status beside the form", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("server-status")).toContainText(/online/i);
    await expect(page.getByTestId("server-status")).toContainText(
      new URL(page.url()).hostname,
    );
  });

  test("logs in with valid credentials", async ({ page }) => {
    await login(page);
    await expectOpenWorkspace(page, /Personal/);
  });

  test("shows an error for invalid credentials", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel(/email address/i).fill("wrong@example.com");
    await page.getByLabel(/^password$/i).fill("wrongpassword");
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await expect(page.getByRole("alert")).toContainText(
      /failed to authenticate|invalid|incorrect/i,
      { timeout: 5_000 },
    );
    await expect(
      page.getByRole("heading", { name: /welcome back/i }),
    ).toBeVisible();
  });

  test("masks the password field", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByLabel(/^password$/i)).toHaveAttribute(
      "type",
      "password",
    );
  });

  test("has no reset by e-mail and says whom to ask", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: /forgot password/i })).toHaveCount(0);
    await expect(page.getByText(/ask the person who runs this server to reset it/i)).toBeVisible();
  });
});

test.describe("Signed in", () => {
  test("stays signed in after a reload, and signs out", async ({ page }) => {
    await page.goto("/");
    await page.reload();
    await expect(
      page.getByRole("navigation", { name: "Views" }).first(),
    ).toBeVisible({ timeout: TIMEOUTS.login });
    await openSettingsPage(page);
    await openSettingsSection(page, "Sign-in and security");
    await expect(page.getByTestId("signed-in-as")).toHaveText(TEST_USER.email);

    await page.getByRole("button", { name: /sign out/i }).click();
    await expect(
      page.getByRole("heading", { name: /welcome back/i }),
    ).toBeVisible();

    await page.reload();
    await expect(
      page.getByRole("heading", { name: /welcome back/i }),
    ).toBeVisible();
  });
});

test.describe("Session expiry", () => {
  test("asks to reconnect when the server stops accepting the session, then returns to sign-in", async ({
    page,
  }) => {
    await page.clock.install();
    await openSignedIn(page);

    // From now on the server rejects the session.
    const unauthorized = {
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({
        status: 401,
        message: "The request requires valid record authorization token.",
        data: {},
      }),
    };
    await page.route("**/api/collections/users/records/**", (route) =>
      route.fulfill(unauthorized),
    );
    await page.route("**/api/collections/users/auth-refresh", (route) =>
      route.fulfill(unauthorized),
    );

    // The session check runs every minute.
    await page.clock.fastForward("02:00");
    const prompt = page.getByRole("dialog");
    await expect(prompt).toContainText(/session has expired/i);

    await prompt.getByRole("button", { name: /reconnect/i }).click();
    await prompt.getByRole("button", { name: /^sign in$/i }).click();
    await expect(
      page.getByRole("heading", { name: /welcome back/i }),
    ).toBeVisible();
  });
});

test.describe("Workspaces", () => {
  test("creates a workspace, switches to it and back", async ({ page }) => {
    await openSignedIn(page);

    await account(page).click();
    await page.getByRole("button", { name: /new workspace/i }).click();
    await page.getByLabel(/^name$/i).fill("Side project");
    await page.getByRole("button", { name: /^create$/i }).click();
    await expect(page.getByLabel(/^name$/i)).toHaveCount(0);
    await expectOpenWorkspace(page, /Side project/);

    await account(page).click();
    await workspaceButton(page, /personal/i).click();
    await expectOpenWorkspace(page, /Personal/);

    // The choice is remembered across a reload.
    await account(page).click();
    await workspaceButton(page, /side project/i).click();
    await page.reload();
    await expectOpenWorkspace(page, /Side project/, TIMEOUTS.login);
  });
});
