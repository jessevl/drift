/**
 * @file file-types.spec.ts
 * @description End-to-end tests of the previews and viewers for common file types against the real backend: the text family (code, minified JSON, delimited text, Markdown extras, SVG toggles), Office outlines, raw photos, EPUB and audio, 3D models, and a matrix that opens every fixture in Quick Look and in the side panel.
 *
 * The fixtures are uploaded once into a throwaway folder of the demo workspace.
 */
import { expect, test, type Locator } from "@playwright/test";
import { createFolder, openFolder, quickLook, removeFolder, session, row, showInPanel, showInQuickLook, thumbsOf, waitForMeta, waitForThumbs, watchDialogs, type Folder } from "./file-types-helpers";
import { pickOption } from './select-helpers';

test.describe.configure({ mode: "serial" });
// The listing is virtualized and the selection bar floats over the last rows: a tall window keeps every row clear of it.
test.use({ viewport: { width: 1440, height: 2600 } });

const TEXT_FAMILY = ["code.rs", "minified.json", "semi.csv", "tasks.md", "alpha.svg", "image.png"];
/** A delimited file over the 10,000-row cap, built here instead of committed. */
const BIG_CSV = { name: "big.csv", buffer: Buffer.from("id,label\n" + Array.from({ length: 10_500 }, (_, i) => `${i},row-${i}`).join("\n") + "\n") };

const RAW = ["shot.nef", "nopreview.dng", "photo.heic"];
const MEDIA = ["story.epub", "song.mp3", "song.flac", "clip.webm", "clip.mp4", "cube.stl", "cube.3mf"];
const PLAIN = ["small.pdf", "letter.docx", "book.xlsx", "notes.txt", "data.json", "table.csv", "readme.md", "vector.svg", "broken.mov"];
const OFFICE = ["deck.pptx", "plain.pptx", "letter.odt", "talk.odp", "thumb.docx", "thumb.xlsx", "sheet.ods", "bundle.zip", "locked.zip"];

let folder: Folder;

test.beforeAll(async ({ browser }) => {
  folder = await createFolder(browser, "File types test", [...TEXT_FAMILY, BIG_CSV, ...OFFICE, ...RAW, ...MEDIA, ...PLAIN]);
});

test.afterAll(async ({ browser }) => {
  await removeFolder(browser, folder.id);
});

test.describe("35b · text family", () => {
  test("a Rust file opens with its source in Quick Look and the side panel", async ({ page }) => {
    await openFolder(page, folder.id, "code.rs");
    const body = await showInQuickLook(page, "code.rs");
    await expect(body.getByTestId("text-editor")).toContainText("rust-fixture-marker", { timeout: 15_000 });
    // The language parsed it: a keyword is wrapped in a highlight span.
    await expect(body.getByTestId("text-editor").locator(".cm-line span").first()).toBeVisible();
    await page.keyboard.press("Escape");
    const panel = await showInPanel(page, "code.rs");
    await expect(panel.getByTestId("viewer-text")).toContainText("fn main", { timeout: 15_000 });
  });

  test("a minified JSON line is shown pretty-printed", async ({ page }) => {
    await openFolder(page, folder.id, "minified.json");
    const panel = await showInPanel(page, "minified.json");
    await expect(panel.getByTestId("viewer-text")).toContainText("minified-json-fixture", { timeout: 15_000 });
    expect(await panel.getByTestId("viewer-text").locator(".cm-line").count()).toBeGreaterThan(5);
  });

  test("a semicolon CSV splits into columns with a header row", async ({ page }) => {
    await openFolder(page, folder.id, "semi.csv");
    const body = await showInQuickLook(page, "semi.csv");
    await expect(body.getByRole("columnheader", { name: "qty" })).toBeVisible({ timeout: 15_000 });
    await expect(body.getByRole("gridcell", { name: "has; a semicolon" })).toBeVisible();
    await expect(body.getByTestId("sheet-rows")).toHaveText("3 rows");
  });

  test("a CSV over 10,000 rows says how many there are", async ({ page }) => {
    await openFolder(page, folder.id, "big.csv");
    const body = await showInQuickLook(page, "big.csv");
    await expect(body.getByTestId("sheet-rows")).toHaveText("First 10,000 of 10,500 rows", { timeout: 15_000 });
  });

  test("Markdown shows read-only checkboxes, footnotes and an image from its folder", async ({ page }) => {
    await openFolder(page, folder.id, "tasks.md");
    const body = await showInQuickLook(page, "tasks.md");
    const markdown = body.getByTestId("viewer-markdown");
    await expect(markdown.getByRole("heading", { name: "Tasks fixture" })).toBeVisible({ timeout: 15_000 });
    const boxes = markdown.locator("input[type=checkbox]");
    await expect(boxes).toHaveCount(2);
    await expect(boxes.first()).toBeChecked();
    await expect(boxes.first()).toBeDisabled();
    await expect(markdown.locator(".footnotes li")).toHaveCount(2);
    // A footnote link scrolls to the note and keeps the address.
    const url = page.url();
    await markdown.locator("sup.fnref a").first().click();
    expect(page.url()).toBe(url);
    // The image next to the file is found; the missing one has no source at all.
    const pixel = markdown.getByRole("img", { name: "Pixel" });
    await expect(pixel).toBeVisible();
    await expect.poll(() => pixel.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 15_000 }).toBe(true);
    expect(await markdown.locator("img[alt=Missing]").getAttribute("src")).toBeNull();
  });

  test("an SVG has a checkerboard toggle and a source view", async ({ page }) => {
    await openFolder(page, folder.id, "alpha.svg");
    const body = await showInQuickLook(page, "alpha.svg");
    await expect(body.getByTestId("viewer-image")).toBeVisible({ timeout: 15_000 });
    const toggle = body.getByRole("button", { name: "Checkerboard" });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(await body.getByTestId("viewer-image").evaluate((el) => getComputedStyle(el).backgroundImage)).toContain("conic-gradient");
    await body.getByRole("button", { name: "View source" }).click();
    await expect(body.getByTestId("viewer-text")).toContainText("svg-source-marker", { timeout: 15_000 });
    await body.getByRole("button", { name: "Image" }).click();
    await expect(body.getByTestId("viewer-image")).toBeVisible();
  });
});

test.describe("35c · Office outlines and embedded thumbnails", () => {
  test("a pptx shows its slides as cards with notes and pictures", async ({ page }) => {
    await openFolder(page, folder.id, "deck.pptx");
    const body = await showInQuickLook(page, "deck.pptx");
    const cards = body.getByTestId("slide-card");
    await expect(cards).toHaveCount(3, { timeout: 15_000 });
    await expect(cards.first()).toContainText("Deck title slide");
    await expect(cards.first()).toContainText("deck-fixture-marker");
    await expect(cards.nth(2)).toContainText("Closing slide");
    const picture = cards.first().locator("img");
    await expect.poll(() => picture.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 15_000 }).toBe(true);
    await body.getByRole("button", { name: "Notes for slide 1" }).click();
    await expect(body.getByText("speaker note text")).toBeVisible();
  });

  test("the side panel shows the embedded thumbnail of a pptx, or the first slide when there is none", async ({ page, browser }) => {
    await waitForThumbs(browser, folder.ids["deck.pptx"] ?? "");
    await openFolder(page, folder.id, "deck.pptx");
    const withThumb = await showInPanel(page, "deck.pptx");
    await expect(withThumb.getByTestId("viewer-slides").getByRole("img", { name: /First slide of deck\.pptx/ })).toBeVisible({ timeout: 15_000 });
    const plain = await showInPanel(page, "plain.pptx");
    await expect(plain.getByTestId("slide-card")).toContainText("Deck title slide", { timeout: 15_000 });
    await expect(plain.getByText("3 slides")).toBeVisible();
  });

  test("odp shows slide cards with notes", async ({ page }) => {
    await openFolder(page, folder.id, "talk.odp");
    const body = await showInQuickLook(page, "talk.odp");
    const cards = body.getByTestId("slide-card");
    await expect(cards).toHaveCount(2, { timeout: 15_000 });
    await expect(cards.first()).toContainText("odp-fixture-marker");
    await body.getByRole("button", { name: "Notes for slide 1" }).click();
    await expect(body.getByText("odp speaker note")).toBeVisible();
  });

  test("odt shows a document, drops a javascript link and runs nothing", async ({ page }) => {
    const dialogs = watchDialogs(page);
    await openFolder(page, folder.id, "letter.odt");
    const body = await showInQuickLook(page, "letter.odt");
    const doc = body.getByTestId("viewer-odt");
    await expect(doc.getByRole("heading", { name: "Letter heading" })).toBeVisible({ timeout: 15_000 });
    await expect(doc.getByText("odt-fixture-marker")).toBeVisible();
    await expect(doc.locator("strong")).toHaveText("bold words");
    await expect(doc.getByRole("listitem")).toHaveCount(2);
    await expect(doc.getByRole("cell", { name: "cell-b" })).toBeVisible();
    const safe = doc.getByRole("link", { name: "safe link" });
    await expect(safe).toHaveAttribute("target", "_blank");
    await expect(safe).toHaveAttribute("rel", /noopener/);
    // The script link keeps its text and loses its address.
    await expect(doc.getByText("script link")).toBeVisible();
    expect(await doc.locator('a[href^="javascript:"]').count()).toBe(0);
    const inline = doc.locator("img");
    await expect.poll(() => inline.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 15_000 }).toBe(true);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as unknown as { __odtRan?: boolean }).__odtRan)).toBeUndefined();
    expect(dialogs).toEqual([]);
  });

  test("OpenDocument spreadsheets open in the grid", async ({ page }) => {
    await openFolder(page, folder.id, "sheet.ods");
    const body = await showInQuickLook(page, "sheet.ods");
    await expect(body.getByRole("gridcell", { name: "ods-cell-alpha" })).toBeVisible({ timeout: 15_000 });
  });

  test("Office files with an embedded thumbnail get one; files without it keep the glyph", async ({ browser }) => {
    for (const name of ["thumb.docx", "thumb.xlsx", "deck.pptx", "letter.odt", "talk.odp"]) await waitForThumbs(browser, folder.ids[name] ?? "");
    // plain.pptx had the same time to get thumbnails: it must still have none.
    expect(await thumbsOf(browser, folder.ids["plain.pptx"] ?? "")).toEqual({});
  });

  test("a zip previews a text entry inside the viewer", async ({ page }) => {
    await openFolder(page, folder.id, "bundle.zip");
    const body = await showInQuickLook(page, "bundle.zip");
    await body.getByRole("button", { name: "Preview guide.txt" }).click();
    await expect(body.getByTestId("archive-entry")).toContainText("guide.txt");
    await expect(body.getByTestId("viewer-text")).toContainText(/\S/, { timeout: 15_000 });
    await body.getByRole("button", { name: "Back to the list" }).click();
    await expect(body.getByRole("treeitem", { name: /top\.txt/ })).toBeVisible();
  });

  test("a password-protected zip says so and offers no previews", async ({ page }) => {
    await openFolder(page, folder.id, "locked.zip");
    const body = await showInQuickLook(page, "locked.zip");
    await expect(body.getByTestId("archive-encrypted")).toContainText("password protected", { timeout: 15_000 });
    await expect(body.getByRole("button", { name: /^Preview / })).toHaveCount(0);
  });

  test("a hostile entry path finds nothing", async ({ page }) => {
    await openFolder(page, folder.id, "bundle.zip");
    const { token } = await session(page);
    for (const p of ["../etc/passwd", "/etc/passwd", "docs/../../x"]) {
      const response = await page.request.get(`/api/items/${folder.ids["bundle.zip"]}/entry`, { headers: { Authorization: token }, params: { path: p } });
      expect(response.status(), p).toBe(404);
    }
  });
});

test.describe("35d · raw photos and HEIC", () => {
  test("a raw photo shows the camera's JPEG preview with a RAW chip", async ({ page, browser }) => {
    await waitForThumbs(browser, folder.ids["shot.nef"] ?? "", "l");
    await openFolder(page, folder.id, "shot.nef");
    const body = await showInQuickLook(page, "shot.nef");
    const image = body.getByTestId("viewer-image");
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 15_000 }).toBe(true);
    await expect(body.getByTestId("viewer-image-note")).toHaveText("RAW preview");
    await page.keyboard.press("Escape");
    const panel = await showInPanel(page, "shot.nef");
    await expect(panel.getByTestId("viewer-image")).toBeVisible({ timeout: 15_000 });
  });

  test("the info drawer lists the camera facts of a raw photo", async ({ page, browser }) => {
    await waitForMeta(browser, folder.ids["shot.nef"] ?? "", "exif");
    await openFolder(page, folder.id, "shot.nef");
    const body = await showInQuickLook(page, "shot.nef");
    await expect(body.getByTestId("viewer-image")).toBeVisible({ timeout: 15_000 });
    await quickLook(page).getByRole("button", { name: "Info" }).click();
    const info = quickLook(page).getByTestId("quicklook-info");
    await expect(info).toContainText("Fixture Co Model One");
    await expect(info).toContainText("Fixture 50mm f/2.8");
    await expect(info).toContainText("ISO 400 · ƒ/2.8 · 1/250 s");
    await expect(info).toContainText("50 mm");
  });

  test("a raw file without a preview says so and offers the download", async ({ page }) => {
    await openFolder(page, folder.id, "nopreview.dng");
    const body = await showInQuickLook(page, "nopreview.dng");
    await expect(body.getByText(/No preview is available for this raw photo/)).toBeVisible({ timeout: 15_000 });
    await expect(body.getByRole("link", { name: "Download" })).toBeVisible();
  });

  test("a HEIC photo says it was converted for preview", async ({ page, browser }) => {
    await waitForThumbs(browser, folder.ids["photo.heic"] ?? "", "l");
    await openFolder(page, folder.id, "photo.heic");
    const body = await showInQuickLook(page, "photo.heic");
    await expect(body.getByTestId("viewer-image-note")).toHaveText("Converted for preview", { timeout: 15_000 });
  });
});

/** An image that loaded and decoded. */
async function decoded(image: Locator): Promise<void> {
  await expect(image).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 15_000 }).toBe(true);
}

/** A WebGL canvas that drew something: more than one color among its pixels. */
async function drawn(canvas: Locator): Promise<void> {
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(
      () =>
        canvas.evaluate((el: HTMLCanvasElement) => {
          const copy = document.createElement("canvas");
          copy.width = 64;
          copy.height = 48;
          const context = copy.getContext("2d");
          if (!context) return 0;
          context.drawImage(el, 0, 0, 64, 48);
          const data = context.getImageData(0, 0, 64, 48).data;
          const colors = new Set<number>();
          for (let i = 0; i < data.length; i += 4) colors.add(((data[i] ?? 0) << 16) | ((data[i + 1] ?? 0) << 8) | (data[i + 2] ?? 0) | ((data[i + 3] ?? 0) << 24));
          return colors.size;
        }),
      { timeout: 20_000 },
    )
    .toBeGreaterThan(2);
}

test.describe("35e · EPUB, audio and video posters", () => {
  test("an EPUB opens at its first chapter, jumps by the contents, and remembers where it was", async ({ page }) => {
    const dialogs = watchDialogs(page);
    await openFolder(page, folder.id, "story.epub");
    let body = await showInQuickLook(page, "story.epub");
    const chapter = () => body.frameLocator("iframe").first().locator("body");
    await expect(chapter()).toContainText("epub-chapter-one-marker", { timeout: 20_000 });
    // The chapter's script and its onerror handler must not have run.
    await page.waitForTimeout(500);
    expect(dialogs).toEqual([]);
    for (const frame of page.frames()) expect(await frame.evaluate(() => (window as unknown as { __epubRan?: boolean }).__epubRan)).toBeUndefined();
    expect(await body.locator("iframe").first().getAttribute("sandbox")).toBe("allow-same-origin");

    await body.getByRole("button", { name: "Contents" }).click();
    await body.getByRole("button", { name: "Second chapter" }).click();
    await expect(chapter()).toContainText("epub-chapter-two-marker", { timeout: 15_000 });
    await expect(body.getByTestId("epub-progress")).toContainText("%", { timeout: 20_000 });

    // Closing and opening again returns to the second chapter.
    await page.keyboard.press("Escape");
    body = await showInQuickLook(page, "story.epub");
    await expect(chapter()).toContainText("epub-chapter-two-marker", { timeout: 20_000 });
    await body.getByRole("button", { name: "Text size 3 of 3" }).click();
    await expect(body.getByRole("button", { name: "Text size 3 of 3" })).toHaveAttribute("aria-pressed", "true");
  });

  test("an EPUB gets its cover as the thumbnail", async ({ page, browser }) => {
    await waitForThumbs(browser, folder.ids["story.epub"] ?? "");
    await openFolder(page, folder.id, "story.epub");
    const panel = await showInPanel(page, "story.epub");
    await decoded(panel.getByTestId("viewer-epub").getByRole("img", { name: /Cover of story\.epub/ }));
  });

  test("an MP3 shows its tags and cover, plays, and has a waveform", async ({ page, browser }) => {
    await waitForThumbs(browser, folder.ids["song.mp3"] ?? "");
    await waitForMeta(browser, folder.ids["song.mp3"] ?? "", "audio");
    await openFolder(page, folder.id, "song.mp3");
    const body = await showInQuickLook(page, "song.mp3");
    await expect(body.getByTestId("audio-title")).toHaveText("Fixture Song", { timeout: 15_000 });
    await expect(body.getByTestId("audio-subtitle")).toHaveText("Fixture Band · Fixture Album · 2021");
    await decoded(body.getByTestId("audio-cover"));
    await expect(body.getByTestId("audio-waveform")).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => body.getByTestId("viewer-media").evaluate((el: HTMLAudioElement) => el.duration > 0), { timeout: 15_000 }).toBe(true);
    const play = body.getByRole("button", { name: "Play", exact: true });
    await play.click();
    await expect(body.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    await body.getByRole("button", { name: /Playback speed/ }).click();
    expect(await body.getByTestId("viewer-media").evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.25);
  });

  test("a FLAC shows its tags", async ({ page, browser }) => {
    await waitForMeta(browser, folder.ids["song.flac"] ?? "", "audio");
    await openFolder(page, folder.id, "song.flac");
    const body = await showInQuickLook(page, "song.flac");
    await expect(body.getByTestId("audio-title")).toHaveText("Fixture Lossless", { timeout: 15_000 });
  });

  test("the audio cover is the Drive tile", async ({ page, browser }) => {
    await waitForThumbs(browser, folder.ids["song.mp3"] ?? "");
    const thumbs = await thumbsOf(browser, folder.ids["song.mp3"] ?? "");
    expect(Object.keys(thumbs).sort()).toEqual(["l", "m", "s"]);
    await openFolder(page, folder.id, "song.mp3");
    await page
      .locator("[data-docked-bar]")
      .getByRole("button", { name: "Grid", exact: true })
      .click();
    const tile = page.getByRole("gridcell", { name: /song\.mp3/ });
    await expect(tile.getByTestId("thumb")).toBeVisible({ timeout: 15_000 });
  });

  // The poster may already exist: the Quick Look strip makes a video's poster in the browser as soon as it shows the clip, and earlier tests open this folder.
  test("a video gets a poster from the browser, and plays at another speed", async ({ page, browser }) => {
    await openFolder(page, folder.id, "clip.webm");
    const body = await showInQuickLook(page, "clip.webm");
    await expect.poll(() => body.getByTestId("viewer-media").evaluate((el: HTMLVideoElement) => el.videoWidth), { timeout: 15_000 }).toBe(160);
    await pickOption(body.getByRole("combobox", { name: "Playback speed" }), "1.5");
    expect(await body.getByTestId("viewer-media").evaluate((el: HTMLVideoElement) => el.playbackRate)).toBe(1.5);
    await waitForThumbs(browser, folder.ids["clip.webm"] ?? "");
    expect(await waitForMeta(browser, folder.ids["clip.webm"] ?? "", "generated")).toBe("client");
  });
});

test.describe("35f · 3D models", () => {
  test("an STL draws, reports its size, answers the keyboard, and gets a thumbnail from the browser", async ({ page, browser }) => {
    await openFolder(page, folder.id, "cube.stl");
    const body = await showInQuickLook(page, "cube.stl");
    await expect(body.getByTestId("model3d-stats")).toBeVisible({ timeout: 20_000 });
    await drawn(body.getByTestId("model3d-canvas"));
    await expect(body.getByTestId("model3d-stats")).toHaveText("20.0 × 20.0 × 20.0 mm · 12 triangles");
    const before = await body.getByTestId("model3d-canvas").evaluate((el: HTMLCanvasElement) => el.toDataURL());
    await body.getByTestId("viewer-model3d").focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
    await expect.poll(() => body.getByTestId("model3d-canvas").evaluate((el: HTMLCanvasElement) => el.toDataURL()), { timeout: 5_000 }).not.toBe(before);
    await page.keyboard.press("0");
    await body.getByRole("button", { name: "Wireframe" }).click();
    await expect(body.getByRole("button", { name: "Wireframe" })).toHaveAttribute("aria-pressed", "true");
    await body.getByRole("button", { name: "Grid" }).click();
    await waitForThumbs(browser, folder.ids["cube.stl"] ?? "");
  });

  test("a 3MF draws and has the thumbnail it carries", async ({ page, browser }) => {
    await openFolder(page, folder.id, "cube.3mf");
    const body = await showInQuickLook(page, "cube.3mf");
    await expect(body.getByTestId("model3d-stats")).toBeVisible({ timeout: 20_000 });
    await drawn(body.getByTestId("model3d-canvas"));
    await expect(body.getByTestId("model3d-stats")).toContainText("12 triangles");
    await waitForThumbs(browser, folder.ids["cube.3mf"] ?? "");
    const thumbs = await thumbsOf(browser, folder.ids["cube.3mf"] ?? "");
    expect(Object.keys(thumbs)).toContain("l");
  });
});

/** What shows a format in a viewer: `full` in Quick Look, `panel` in the side panel (compact). */
interface Check {
  name: string;
  full: (scope: Locator) => Promise<void>;
  panel: (scope: Locator) => Promise<void>;
}
const see = (testId: string, text?: string | RegExp) => async (scope: Locator) => {
  const target = scope.getByTestId(testId).first();
  await expect(target).toBeVisible({ timeout: 20_000 });
  if (text !== undefined) await expect(target).toContainText(text, { timeout: 20_000 });
};
const seeImage = (testId = "viewer-image") => async (scope: Locator) => decoded(scope.getByTestId(testId));
const cell = (role: "gridcell" | "cell", name: string) => async (scope: Locator) => expect(scope.getByRole(role, { name })).toBeVisible({ timeout: 20_000 });

/** A model that loaded (its canvas exists and the scene has drawn something). */
async function seeModel(scope: Locator): Promise<void> {
  await expect(scope.getByTestId("viewer-model3d")).toBeVisible({ timeout: 20_000 });
  await expect(scope.getByTestId("model3d-canvas")).toBeVisible({ timeout: 20_000 });
  await scope.page().waitForTimeout(500);
  await drawn(scope.getByTestId("model3d-canvas"));
}

const MATRIX: Check[] = [
  { name: "small.pdf", full: async (s) => expect(s.locator('canvas[data-page="1"][data-rendered="true"]')).toBeVisible({ timeout: 30_000 }), panel: async (s) => expect(s.getByTestId("viewer-pdf-thumb").or(s.locator('canvas[data-rendered="true"]'))).toBeVisible({ timeout: 30_000 }) },
  { name: "letter.docx", full: see("viewer-docx", "docx-fixture"), panel: see("viewer-docx") },
  { name: "book.xlsx", full: cell("gridcell", "xlsx-cell-alpha"), panel: cell("cell", "xlsx-cell-alpha") },
  { name: "deck.pptx", full: see("slide-card", "Deck title slide"), panel: see("viewer-slides") },
  { name: "letter.odt", full: see("viewer-odt", "odt-fixture-marker"), panel: see("viewer-odt") },
  { name: "sheet.ods", full: cell("gridcell", "ods-cell-alpha"), panel: cell("cell", "ods-cell-alpha") },
  { name: "talk.odp", full: see("slide-card", "Talk opening"), panel: see("viewer-slides") },
  { name: "table.csv", full: cell("gridcell", "sprocket"), panel: cell("cell", "sprocket") },
  { name: "readme.md", full: async (s) => expect(s.getByRole("heading", { name: "Markdown fixture" })).toBeVisible({ timeout: 20_000 }), panel: async (s) => expect(s.getByRole("heading", { name: "Markdown fixture" })).toBeVisible({ timeout: 20_000 }) },
  { name: "notes.txt", full: see("text-editor", "text-fixture-marker"), panel: see("viewer-text", "text-fixture-marker") },
  { name: "code.rs", full: see("text-editor", "rust-fixture-marker"), panel: see("viewer-text", "rust-fixture-marker") },
  { name: "data.json", full: see("text-editor", "json-fixture"), panel: see("viewer-text", "json-fixture") },
  { name: "vector.svg", full: seeImage(), panel: seeImage() },
  { name: "photo.heic", full: seeImage(), panel: seeImage() },
  { name: "shot.nef", full: seeImage(), panel: seeImage() },
  { name: "clip.webm", full: see("viewer-video"), panel: see("viewer-video") },
  { name: "clip.mp4", full: async (s) => expect(s.getByText("Can’t play this format in the browser.")).toBeVisible({ timeout: 20_000 }), panel: async (s) => expect(s.getByText("Can’t play this format in the browser.")).toBeVisible({ timeout: 20_000 }) },
  { name: "broken.mov", full: async (s) => expect(s.getByText("Can’t play this format in the browser.")).toBeVisible({ timeout: 20_000 }), panel: async (s) => expect(s.getByText("Can’t play this format in the browser.")).toBeVisible({ timeout: 20_000 }) },
  { name: "song.mp3", full: see("audio-title", "Fixture Song"), panel: see("viewer-audio") },
  { name: "song.flac", full: see("audio-title"), panel: see("viewer-audio") },
  { name: "bundle.zip", full: async (s) => expect(s.getByRole("treeitem", { name: /guide\.txt/ })).toBeVisible({ timeout: 20_000 }), panel: see("viewer-archive", "docs") },
  { name: "cube.stl", full: async (s) => seeModel(s), panel: async (s) => seeModel(s) },
  { name: "cube.3mf", full: async (s) => seeModel(s), panel: async (s) => seeModel(s) },
  { name: "story.epub", full: async (s) => expect(s.frameLocator("iframe").first().locator("body")).toContainText("epub-chapter", { timeout: 30_000 }), panel: see("viewer-epub") },
];

test.describe("35f · every format opens in Quick Look and in the side panel", () => {
  for (const check of MATRIX) {
    test(`Quick Look shows ${check.name}`, async ({ page }) => {
      await openFolder(page, folder.id, check.name);
      const body = await showInQuickLook(page, check.name);
      await check.full(body);
    });
    test(`the side panel shows ${check.name}`, async ({ page }) => {
      await openFolder(page, folder.id, check.name);
      const panel = await showInPanel(page, check.name);
      await check.panel(panel);
    });
  }

  test("Quick Look steps through mixed types with the arrows, keeps focus inside, and returns it to the row", async ({ page }) => {
    await openFolder(page, folder.id, "cube.stl");
    const grid = page.getByRole("grid", { name: /Contents of/ });
    await row(page, "cube.stl").click();
    await grid.focus();
    await page.keyboard.press("Space");
    const dialog = quickLook(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toBeFocused();
    const kinds = new Set<string>();
    for (let step = 0; step < 8; step++) {
      kinds.add(((await dialog.getByTestId("quicklook-title").textContent()) ?? "").split(".").pop() ?? "");
      await page.keyboard.press("ArrowRight");
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    expect(kinds.size).toBeGreaterThan(3);
    const last = ((await dialog.getByTestId("quicklook-title").textContent()) ?? "").trim();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(grid).toBeFocused();
    await expect(row(page, last)).toHaveAttribute("aria-selected", "true");
  });
});
