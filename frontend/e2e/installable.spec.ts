/**
 * @file installable.spec.ts
 * @description The installability check of the PWA, on a production build: the page links a valid manifest (name, standalone display, icons, theme color, share target), a service worker with a fetch handler controls it, Chromium reports no installability errors (the check Lighthouse's "installable" audit makes), and the shell loads offline from the precache.
 *
 * Builds the app into `.pwa-dist` and serves it with `vite preview` on a port the system picks, with the API proxied to the
 * test backend. Lighthouse 12 dropped its PWA category, so the audit's installability criteria are asked of Chromium directly
 * (`Page.getInstallabilityErrors`); see the hand-off notes.
 */
import { expect, test } from "@playwright/test";
import { OWN_PORT } from "./ports";
import type { AddressInfo } from "node:net";
import { build, preview } from "vite";

const OUT = ".pwa-dist";

interface Manifest {
  name: string;
  short_name: string;
  display: string;
  theme_color: string;
  start_url: string;
  icons: Array<{ src: string; sizes: string; purpose?: string }>;
  share_target: {
    action: string;
    method: string;
    enctype: string;
    params: { files: Array<{ name: string; accept: string[] }> };
  };
}

test("a production build is installable and its shell loads offline", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const backend = `http://localhost:${OWN_PORT}`;
  await build({ logLevel: "error", build: { outDir: OUT, emptyOutDir: true } });
  const server = await preview({
    logLevel: "error",
    build: { outDir: OUT },
    preview: {
      host: "127.0.0.1",
      port: 0,
      strictPort: false,
      proxy: { "/api": { target: backend, changeOrigin: true } },
    },
  });
  try {
    const { port } = server.httpServer.address() as AddressInfo;
    const origin = `http://127.0.0.1:${port}`;
    const context = await browser.newContext({
      baseURL: origin,
      serviceWorkers: "allow",
    });
    const page = await context.newPage();
    await page.goto("/");
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
      undefined,
      { timeout: 30_000 },
    );

    // The manifest.
    const href = await page
      .locator('link[rel="manifest"]')
      .getAttribute("href");
    expect(href).toBeTruthy();
    const manifest = (await (
      await page.request.get(href ?? "")
    ).json()) as Manifest;
    expect(manifest).toMatchObject({
      name: "Drift",
      short_name: "Drift",
      display: "standalone",
      theme_color: "#E8705F",
      start_url: "/",
    });
    expect(manifest.icons.some((icon) => icon.sizes === "192x192")).toBe(true);
    expect(manifest.icons.some((icon) => icon.sizes === "512x512")).toBe(true);
    expect(manifest.icons.some((icon) => icon.purpose === "maskable")).toBe(
      true,
    );
    expect(manifest.share_target).toMatchObject({
      action: "/share-target",
      method: "POST",
      enctype: "multipart/form-data",
    });
    expect(manifest.share_target.params.files[0]?.name).toBe("files");

    // Chromium's own verdict on installability.
    const session = await context.newCDPSession(page);
    const { installabilityErrors } = (await session.send(
      "Page.getInstallabilityErrors",
    )) as { installabilityErrors: Array<{ errorId: string }> };
    expect(installabilityErrors.map((error) => error.errorId)).toEqual([]);

    // The shell comes from the precache when the network is gone.
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator("#root")).not.toBeEmpty({ timeout: 15_000 });
    await expect(page).toHaveTitle("Drift");
    await context.close();
  } finally {
    await server.close();
  }
});
