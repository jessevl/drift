/**
 * @file mp4-chrome.spec.ts
 * @description Real MP4 playback in installed Google Chrome. The Chromium that Playwright downloads has no H.264 decoder (so file-types.spec.ts expects the "Can't play" message for clip.mp4); Chrome has one, so here the H.264 fixture clip-h264.mp4 must open in Quick Look, load its metadata and advance when played.
 *
 * Runs in the `chrome` project (channel: 'chrome') and is skipped when Chrome is not installed. The fixture is rebuilt by e2e/fixtures/preview/make-clip-h264.sh.
 */
import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { createFolder, openFolder, removeFolder, showInQuickLook, type Folder } from "./file-types-helpers";

/** Where Google Chrome lives on macOS, Linux and Windows; CHROME_PATH names it when it is somewhere else. */
const CHROME_PATHS = [
  process.env.CHROME_PATH ?? "",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
];
const hasChrome = CHROME_PATHS.some((candidate) => candidate !== "" && existsSync(candidate));

test.skip(!hasChrome, "Google Chrome is not installed (the bundled Chromium cannot decode H.264)");
test.describe.configure({ mode: "serial" });

let folder: Folder;

test.beforeAll(async ({ browser }) => {
  folder = await createFolder(browser, "MP4 in Chrome", ["clip-h264.mp4"]);
});

test.afterAll(async ({ browser }) => {
  await removeFolder(browser, folder.id);
});

test("an H.264 MP4 plays in Quick Look", async ({ page }) => {
  await openFolder(page, folder.id, "clip-h264.mp4");
  const body = await showInQuickLook(page, "clip-h264.mp4");
  await expect(body.getByTestId("viewer-video")).toBeVisible({ timeout: 20_000 });
  await expect(body.getByText("Can’t play this format in the browser.")).toHaveCount(0);

  const video = body.locator("video");
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.videoWidth), { timeout: 20_000 }).toBe(64);
  await video.evaluate(async (el: HTMLVideoElement) => {
    el.muted = true;
    await el.play();
  });
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime), { timeout: 10_000 }).toBeGreaterThan(0.2);
});
