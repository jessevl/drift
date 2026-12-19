/**
 * @file office-contract.spec.ts
 * @description The BetterOffice contract (src/items/office/builtin/boContract.ts) against the editors as they render: a real
 * Word document, workbook and deck (fixtures/office: a table, a picture, a link and a footer, three sheets, three slides with shapes and a picture) open in the editor, and
 * the spec checks that every command id the contract lists is in that editor's command registry, that every DOM constant
 * and CSS hook resolves where the code expects it (with the synthetic keys doing what the code sends them for), and that
 * the inline colours editorTheme.css remaps still occur in the rendered editors. Run it after every BetterOffice upgrade
 * (docs/guides/OFFICE.md); a failure names the constant to look at.
 *
 * The command stores are not on any global: the spec reads them from the props of Drift's tool row (the nearest React
 * component above `office-tool-row` with a `store` prop), which is Drift's own code, not the editor's.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  CSS_HOOKS,
  DOCX_COMMANDS,
  DOCX_DELETE_KEY,
  DOCX_DOM,
  PPTX_COMMANDS,
  PPTX_DOM,
  PPTX_MOVE_KEYS,
  XLSX_COMMANDS,
  XLSX_DOM,
} from "../src/items/office/builtin/boContract";
import { DEMO_STATE } from "./ports";
import { openSignedIn } from "./test-config";

test.use({ storageState: DEMO_STATE, viewport: { width: 1440, height: 900 } });
// The colour check adds up what the three editors rendered, so the tests share one worker, in order.
test.describe.configure({ mode: "serial" });

const BUILTIN = path.join(import.meta.dirname, "../src/items/office/builtin");
const FIXTURES = path.join(import.meta.dirname, "fixtures", "office");

/* The colour rules of editorTheme.css --------------------------------------------------------------------------- */

/** Every selector of editorTheme.css that matches an inline style, split at the top-level commas of each rule. */
function colourSelectors(): string[] {
  const css = readFileSync(path.join(BUILTIN, "editorTheme.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const out: string[] = [];
  for (const rule of css.split("}")) {
    const head = rule.split("{")[0]?.trim() ?? "";
    if (!head.includes("[style")) continue;
    let depth = 0;
    let current = "";
    for (const char of head) {
      if (char === "(") depth += 1;
      if (char === ")") depth -= 1;
      if (char === "," && depth === 0) {
        out.push(current.trim());
        current = "";
      } else current += char;
    }
    out.push(current.trim());
  }
  return out;
}

/** What a selector remaps: the property kind and the colour, e.g. "border rgb(224, 224, 224)". */
function colourOf(selector: string): string {
  const colour = selector.match(/rgb\([^)]*\)/)?.[0] ?? "?";
  const kind = /\[style\*="border"\]/.test(selector) ? "border" : /background/.test(selector) ? "background" : "color";
  return `${kind} ${colour}`;
}

const SELECTORS = colourSelectors();

/**
 * Colours editorTheme.css remaps that this spec does not get BetterOffice 0.6.1 to render. Each must still occur in the
 * editors' bundles (checked below), and must leave this list once the spec reaches it (also checked), so the list only
 * holds what the spec cannot see. Look at these by hand after an upgrade (light and dark).
 */
const UNREACHED: Record<string, string> = {
  // The editors' own toolbars, which Drift turns off (`toolbar={null}`; Drift's tool row instead): their ink, muted ink,
  // accent and hover fall back to these behind the --bo-toolbar-* variables, and pressed or primary buttons use them.
  "background rgb(31, 31, 31)": "toolbar accent (off in Drift)",
  "color rgb(31, 31, 31)": "toolbar ink (off in Drift)",
  "color rgb(68, 71, 70)": "toolbar muted ink (off in Drift)",
  "background rgb(243, 243, 243)": "toolbar and canvas-drawn header fill",
  "color rgb(32, 32, 32)": "canvas-drawn header text",
  // The slide editor's agent proposals and review panel, which Drift does not use.
  "background rgb(67, 56, 202)": "proposal primary button",
  "border rgb(67, 56, 202)": "proposal primary button",
  "color rgb(67, 56, 202)": "proposal author",
  "border rgb(219, 227, 238)": "proposals panel and cards",
  "border rgb(238, 242, 247)": "proposal change rows",
  "color rgb(100, 116, 139)": "proposal counts and notes",
  "color rgb(112, 112, 112)": "proposal and empty-list captions",
  "color rgb(64, 64, 64)": "proposal notes",
  "color rgb(71, 85, 105)": "slide presence badges (live co-editing, not in Drift)",
  // States the spec does not open: the slide editor's selection handles, loading, empty, error and layout pickers, and
  // the spreadsheet's dialogs other than Find (custom number format, link, sort), its tab arrows and menus.
  "background rgb(37, 99, 235)": "slide selection handles",
  "border rgb(37, 99, 235)": "slide selection outline",
  "color rgb(37, 99, 235)": "slide selection",
  "background rgb(50, 94, 230)": "slide editor primary buttons",
  "color rgb(50, 94, 230)": "slide editor links and accents",
  "background rgb(26, 115, 232)": "primary buttons in dialogs",
  "border rgb(26, 115, 232)": "focused fields in dialogs",
  "color rgb(26, 115, 232)": "links in dialogs",
  "color rgb(33, 115, 70)": "spreadsheet accent text",
  "background rgb(243, 245, 248)": "slide editor while loading",
  "background rgb(248, 250, 252)": "layout previews",
  "color rgb(17, 24, 39)": "default text of a new text box",
  "color rgb(57, 68, 90)": "slide titles under thumbnails",
  "color rgb(107, 117, 135)": "empty deck message",
  "color rgb(112, 117, 122)": "sheet tab scroll arrows",
  "border rgb(199, 202, 207)": "spreadsheet tooltips",
  "border rgb(208, 208, 208)": "spreadsheet dropdown lists",
};

/** The editors' code, where an unreached colour must still be found (as `#rrggbb`). */
function bundleText(): string {
  const roots = ["xlsx-react", "xlsx", "pptx-react", "pptx"].map((name) => path.join(import.meta.dirname, "../node_modules/@betteroffice", name, "dist"));
  let text = "";
  for (const root of roots) {
    for (const entry of readdirRecursive(root)) if (/\.(m?js)$/.test(entry)) text += readFileSync(entry, "utf8").toLowerCase();
  }
  return text;
}

function readdirRecursive(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
}

const hexOf = (rgb: string) => `#${(rgb.match(/\d+/g) ?? []).map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`;

/** The colour selectors that matched something, over every state of every editor. */
const matchedSelectors = new Set<string>();

async function noteColours(page: Page): Promise<void> {
  const matched = await page.evaluate((selectors) => selectors.filter((selector) => document.querySelector(selector) !== null), SELECTORS);
  for (const selector of matched) matchedSelectors.add(selector);
}

/* Opening a document and reaching its command store --------------------------------------------------------------- */

async function auth(page: Page): Promise<{ token: string; workspace: string }> {
  return page.evaluate(() => {
    const session = JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as { token?: string };
    const space = JSON.parse(localStorage.getItem("drift-workspace") ?? "{}") as { state?: { currentWorkspaceId?: string } };
    return { token: session.token ?? "", workspace: space.state?.currentWorkspaceId ?? "" };
  });
}

/** Uploads the fixture of `kind`, opens it in the editor and returns its id (removed again by `remove`). */
async function open(page: Page, kind: "docx" | "xlsx" | "pptx"): Promise<string> {
  await openSignedIn(page, "/drive");
  const { token, workspace } = await auth(page);
  const response = await page.request.post("/api/uploads/batch", {
    headers: { Authorization: token },
    multipart: { workspace, parent: "", conflict: "suffix", file: { name: `contract-${Date.now()}.${kind}`, mimeType: "application/octet-stream", buffer: readFileSync(path.join(FIXTURES, `kitchen.${kind}`)) } },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const id = ((await response.json()) as { results: { item?: string }[] }).results[0]?.item ?? "";
  expect(id).toBeTruthy();
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId("builtin-office")).toHaveAttribute("data-save", "saved", { timeout: 30_000 });
  await expect.poll(() => page.evaluate(exposeTools), { message: "Drift's tool row has the editor's command store", timeout: 30_000 }).toBe(true);
  return id;
}

async function remove(page: Page, id: string): Promise<void> {
  const { token } = await auth(page);
  await page.request.delete(`/api/items/${id}`, { headers: { Authorization: token } });
  await page.request.delete(`/api/trash/${id}`, { headers: { Authorization: token } });
}

interface ToolProps {
  store?: unknown;
  api?: unknown;
}
interface Fiber {
  memoizedProps?: ToolProps | null;
  return?: Fiber | null;
}

/** Puts the tool row's props (`store`, and Word's `api`) on `window.__boTools` for the checks; true once the store is there. */
function exposeTools(): boolean {
  const row = document.querySelector('[data-testid="office-tool-row"]');
  if (!row) return false;
  const key = Object.keys(row).find((name) => name.startsWith("__reactFiber$"));
  let fiber = key ? ((row as unknown as Record<string, Fiber | undefined>)[key] ?? null) : null;
  while (fiber) {
    if (fiber.memoizedProps?.store) {
      (window as unknown as { __boTools: ToolProps }).__boTools = fiber.memoizedProps;
      return true;
    }
    fiber = fiber.return ?? null;
  }
  return false;
}

/** The ids the editor's registry does not know, with why: no descriptor for the id, or a state that says the command is unsupported. */
async function unknownCommands(page: Page, ids: readonly string[]): Promise<string[]> {
  return page.evaluate((list) => {
    interface Store {
      getDescriptor(id: string): { id?: string } | null | undefined;
      getState(id: string): { disabledReason?: { code?: string; message?: string } } | null | undefined;
    }
    const store = (window as unknown as { __boTools: { store: Store } }).__boTools.store;
    const problem = (id: string): string | null => {
      try {
        if (store.getDescriptor(id)?.id !== id) return `${id}: no descriptor`;
        const reason = store.getState(id)?.disabledReason;
        return reason?.code === "unsupported-command" ? `${id}: unsupported (${reason.message ?? ""})` : null;
      } catch {
        return `${id}: no descriptor`;
      }
    };
    return list.flatMap((id) => problem(id) ?? []);
  }, ids);
}

/**
 * Ids the registry has but reports unsupported in every state, so their tool does nothing.
 * An upgrade that supports it fails the check below until it leaves this list.
 */
const KNOWN_UNSUPPORTED = new Set([
  // Insert > Table of contents: 0.6.1 answers "This action is not supported yet." (tableOfContentsUnsupported).
  "insertTOC: unsupported (This action is not supported yet.)",
]);

/** Checks the command list of one editor, and that the check itself tells a made-up id apart. */
async function checkCommands(page: Page, name: string, ids: readonly string[]): Promise<void> {
  expect(await unknownCommands(page, ["driftNoSuchCommand"]), "the registry check must reject an id the editor does not have").toHaveLength(1);
  const problems = await unknownCommands(page, ids);
  expect(problems.filter((problem) => !KNOWN_UNSUPPORTED.has(problem)), `${name} lists ids this BetterOffice does not have or does not support: rename or drop them (and the tools using them)`).toEqual([]);
  const listed = [...KNOWN_UNSUPPORTED].filter((problem) => ids.includes(problem.split(":")[0] ?? ""));
  expect(listed.filter((problem) => !problems.includes(problem)), "KNOWN_UNSUPPORTED: these work now; take them off the list").toEqual([]);
}

/** Tracks which constants of a contract object a test checked, so a constant added without a check fails the spec. */
function tracker(name: string, constants: Record<string, string>) {
  const checked = new Set<string>();
  return {
    async resolves(page: Page, key: string, message = "") {
      checked.add(key);
      const selector = constants[key] ?? "";
      await expect(page.locator(selector).first(), `${name}.${key} (${selector}) matches nothing${message ? `: ${message}` : ""}`).toBeAttached();
    },
    mark(key: string) {
      checked.add(key);
    },
    done() {
      expect(Object.keys(constants).filter((key) => !checked.has(key)), `${name}: constants this spec does not check yet`).toEqual([]);
    },
  };
}

/* Word -------------------------------------------------------------------------------------------------------------- */

test("Word: the commands, the page and its text input, the link bubble, the footer editor and Delete", async ({ page }) => {
  const id = await open(page, "docx");
  await checkCommands(page, "DOCX_COMMANDS", DOCX_COMMANDS);
  const dom = tracker("DOCX_DOM", DOCX_DOM);
  const hooks = tracker("CSS_HOOKS.docx", CSS_HOOKS.docx);

  await dom.resolves(page, "pages", "a right click there no longer opens Drift's text menu");
  await hooks.resolves(page, "root", "editorTheme.css sets the Word editor's colours on it");
  const surface = page.locator("[data-testid=docx-editor] canvas").first();
  await surface.click();
  await dom.resolves(page, "textInput", "the Menu key and Delete go nowhere");
  await expect(page.locator(DOCX_DOM.textInput).first(), "DOCX_DOM.textInput holds the focus while the caret is in the page").toBeFocused();

  // Delete, as docxKeys sends it: type a word, select its last letter, send the key to the text input.
  const word = `Zq${Date.now() % 10_000}`;
  await page.keyboard.press("Control+End");
  await page.keyboard.type(word);
  await page.keyboard.press("Shift+ArrowLeft");
  await page.evaluate(
    ({ input, key }) => {
      const target = document.querySelector(input) ?? document.activeElement;
      for (const type of ["keydown", "keyup"]) target?.dispatchEvent(new KeyboardEvent(type, { ...key, bubbles: true, cancelable: true }));
    },
    { input: DOCX_DOM.textInput, key: DOCX_DELETE_KEY },
  );
  const bodyText = () =>
    page.evaluate(async () => {
      const api = (window as unknown as { __boTools: { api: { readParagraphs(request: { story: string; view: string }): Promise<unknown> } } }).__boTools.api;
      return JSON.stringify(await api.readParagraphs({ story: "body", view: "accepted" }));
    });
  await expect.poll(bodyText, { message: "DOCX_DELETE_KEY sent to DOCX_DOM.textInput deletes the selection" }).toContain(word.slice(0, -1));
  expect(await bodyText(), "DOCX_DELETE_KEY deleted the selected letter").not.toContain(word);

  // The link bubble: a click on the fixture's link opens it (hidden), and Drift's link pill reads it. The page is a canvas;
  // the editor's accessible mirror of it has the link as an element to aim at (a test aid, not part of the contract).
  const link = await page.locator(".layout-page-mirror a").first().boundingBox();
  expect(link, "the editor's page mirror shows the fixture's link").not.toBeNull();
  await page.mouse.click((link?.x ?? 0) + 20, (link?.y ?? 0) + (link?.height ?? 0) / 2);
  await dom.resolves(page, "linkBubble", "Drift's link pill has nothing to read");
  await hooks.resolves(page, "linkBubble", "editorTheme.css no longer hides the editor's own link bubble");
  await dom.resolves(page, "linkBubbleHref", "the link pill cannot read the link's address");
  await expect(page.locator(DOCX_DOM.linkBubbleHref).first(), "DOCX_DOM.linkBubbleHref carries the link").toHaveAttribute("href", /keuken-co\.example\/offerte/);
  await dom.resolves(page, "linkBubbleRemove", "the link pill's Remove link presses nothing");
  await expect(page.getByTestId("docx-link-pill"), "Drift's link pill shows for the caret's link").toBeVisible();

  // The footer editor: a double click on the fixture's footer opens it (the header margin sits under Drift's tool row, as
  // the stage scrolls under it). The page mirror locates the footer's text (a test aid, as for the link).
  const footer = page.locator(".layout-page-mirror").getByText("Kitchen renovation, spring 2027").first();
  await footer.scrollIntoViewIfNeeded();
  const footerBox = await footer.boundingBox();
  await page.mouse.dblclick((footerBox?.x ?? 0) + 20, (footerBox?.y ?? 0) + (footerBox?.height ?? 0) / 2);
  await dom.resolves(page, "headerFooterEditor", "a right click in a header or footer would open Drift's text menu instead of the editor's");

  dom.done();
  hooks.done();
  await remove(page, id);
});

/* Spreadsheet ------------------------------------------------------------------------------------------------------- */

test("Spreadsheet: the commands, the grid and headers, the sheet tabs, the cell editor and the formula bar", async ({ page }) => {
  const id = await open(page, "xlsx");
  await checkCommands(page, "XLSX_COMMANDS", XLSX_COMMANDS);
  const dom = tracker("XLSX_DOM", XLSX_DOM);
  const hooks = tracker("CSS_HOOKS.xlsx", CSS_HOOKS.xlsx);

  await dom.resolves(page, "grid", "a right click in the cells no longer opens Drift's cell menu");
  for (const part of XLSX_DOM.headers.split(",")) {
    await expect(page.locator(part.trim()), `XLSX_DOM.headers part ${part.trim()} matches nothing: the headers would lose their own menus`).toBeAttached();
  }
  dom.mark("headers");
  await dom.resolves(page, "sheetTab", "the sheet bar lists no sheets");
  const tabs = page.locator(XLSX_DOM.sheetTab);
  await expect(tabs, "XLSX_DOM.sheetTab: one tab per sheet, named by its text").toHaveText(["Budget", "Quotes", "Planning"]);
  await expect(tabs.first(), "XLSX_DOM.sheetTab: aria-selected marks the open sheet").toHaveAttribute("aria-selected", "true");
  await tabs.nth(1).click();
  await expect(tabs.nth(1), "XLSX_DOM.sheetTab: a click opens the sheet").toHaveAttribute("aria-selected", "true");
  await tabs.first().click();
  await hooks.resolves(page, "sheetTabs", "XlsxPane.css and xlsxSheets.css style nothing");
  hooks.mark("sheetTab");
  await hooks.resolves(page, "scroll", "editorTheme.css would recolour the grid's own surface");
  await hooks.resolves(page, "activeCell", "the active cell is no longer coral");
  await noteColours(page);

  // A range: the selection and its fill.
  const grid = await page.locator(XLSX_DOM.grid).boundingBox();
  const x = grid?.x ?? 0;
  const y = grid?.y ?? 0;
  await page.mouse.move(x + 120, y + 40);
  await page.mouse.down();
  await page.mouse.move(x + 400, y + 160, { steps: 5 });
  await page.mouse.up();
  await hooks.resolves(page, "selection", "the selection is no longer coral");
  await hooks.resolves(page, "selectionFill", "the selection's fill is no longer coral");

  // An entry being typed: the cell editor, then the formula bar.
  await page.mouse.click(x + 150, y + 60);
  await page.keyboard.press("F2");
  await dom.resolves(page, "cellEditor", "an autosave would commit a half-typed entry (XlsxPane's entering)");
  await hooks.resolves(page, "cellEditor", "editorTheme.css would recolour the cell editor");
  await noteColours(page);
  await page.keyboard.press("Escape");
  await dom.resolves(page, "formulaInput", "an autosave would commit a half-typed formula (XlsxPane's entering)");
  await page.locator(XLSX_DOM.formulaInput).click();
  expect(await page.evaluate((selector) => document.activeElement?.matches(`.drift-xlsx ${selector}`) ?? false, XLSX_DOM.formulaInput), "XLSX_DOM.formulaInput takes the focus when clicked").toBe(true);
  await page.keyboard.press("Escape");

  // The editor's own surfaces that editorTheme.css recolours: a header's menu and the Find dialog.
  await page.locator('[data-testid="xlsx-column-headers"]').click({ button: "right", position: { x: 120, y: 8 } });
  await expect(page.getByRole("menu", { name: "Column header menu" })).toBeVisible();
  await noteColours(page);
  await page.keyboard.press("Escape");
  await page.evaluate(() => void (window as unknown as { __boTools: { store: { execute(id: string, args: null): Promise<unknown> } } }).__boTools.store.execute("findReplace", null));
  await expect(page.getByRole("dialog")).toBeVisible();
  await noteColours(page);
  await page.keyboard.press("Escape");

  dom.done();
  hooks.done();
  await remove(page, id);
});

/* Slides ------------------------------------------------------------------------------------------------------------ */

test("Slides: the commands, the slide, the strip's thumbnails and buttons, Alt+Arrow and the notes", async ({ page }) => {
  const id = await open(page, "pptx");
  await checkCommands(page, "PPTX_COMMANDS", PPTX_COMMANDS);
  const dom = tracker("PPTX_DOM", PPTX_DOM);
  const hooks = tracker("CSS_HOOKS.pptx", CSS_HOOKS.pptx);
  const root = page.locator(".drift-pptx");

  await dom.resolves(page, "slide", "a right click on a selected object no longer opens Drift's object menu");
  await dom.resolves(page, "thumb", "Drift's slide list and the phone's move buttons see no slides");
  const thumbs = root.locator(PPTX_DOM.thumb);
  await expect(thumbs, "PPTX_DOM.thumb: one per slide").toHaveCount(3);
  await expect(thumbs.first(), "PPTX_DOM.thumb: aria-current marks the open slide").toHaveAttribute("aria-current", "page");
  await expect(thumbs.first(), "PPTX_DOM.thumb: aria-label describes the slide").toHaveAttribute("aria-label", /\S/);
  await expect(thumbs.first().locator("canvas"), "PPTX_DOM.thumb: the picture is a canvas the list copies").toBeAttached();
  await dom.resolves(page, "stripButtons", "the phone's move buttons have nowhere to go");

  // Alt+Arrow on the current thumbnail moves its slide, as PptxSlides and SlideMoveButtons send it.
  const order = () => thumbs.evaluateAll((elements) => elements.map((element) => element.getAttribute("data-slide-id")));
  const before = await order();
  const send = (move: keyof typeof PPTX_MOVE_KEYS) =>
    page.evaluate(
      ({ thumb, key }) => document.querySelector(`.drift-pptx ${thumb}[aria-current="page"]`)?.dispatchEvent(new KeyboardEvent("keydown", { ...key, bubbles: true, cancelable: true })),
      { thumb: PPTX_DOM.thumb, key: PPTX_MOVE_KEYS[move] },
    );
  await send("later");
  await expect.poll(order, { message: "PPTX_MOVE_KEYS.later on the current thumbnail moves its slide one later" }).toEqual([before[1], before[0], before[2]]);
  await send("earlier");
  await expect.poll(order, { message: "PPTX_MOVE_KEYS.earlier on the current thumbnail moves it back" }).toEqual(before);

  for (const key of ["slideCanvas", "slideMirror", "editor", "stripColumn", "slideRow", "thumbNumber", "thumbCanvas", "stripButtons", "notes", "notesLabel", "notesCaption"]) {
    await hooks.resolves(page, key, "a rule in editorTheme.css or PptxPane.css styles nothing");
  }
  // The agent-proposals button is in the editor's own toolbar, which Drift turns off: PptxPane.css's rule for it is a
  // guard for the day it shows. Checked against the bundle, not the page.
  hooks.mark("proposals");
  const pptxBundle = readdirRecursive(path.join(import.meta.dirname, "../node_modules/@betteroffice/pptx-react/dist")).map((file) => readFileSync(file, "utf8")).join("");
  expect(pptxBundle.includes("pptx-proposals-button"), "CSS_HOOKS.pptx.proposals: the editor has no such button any more; drop the rule").toBe(true);
  await noteColours(page);

  dom.done();
  hooks.done();
  await remove(page, id);
});

/* The colours ------------------------------------------------------------------------------------------------------- */

test("editorTheme.css: every inline colour it remaps still occurs in the editors", () => {
  const reached = new Set([...matchedSelectors].map(colourOf));
  const all = [...new Set(SELECTORS.map(colourOf))].sort();
  const missing = all.filter((colour) => !reached.has(colour) && !(colour in UNREACHED));
  expect(missing, "editorTheme.css remaps these, but no editor rendered them: find the colour the new version uses and change the rule (or allowlist it in UNREACHED with the reason)").toEqual([]);
  const stale = Object.keys(UNREACHED).filter((colour) => reached.has(colour));
  expect(stale, "these are allowlisted in UNREACHED but the spec reached them: take them off the list").toEqual([]);
  const unknown = Object.keys(UNREACHED).filter((colour) => !all.includes(colour));
  expect(unknown, "UNREACHED lists colours editorTheme.css no longer remaps").toEqual([]);
  const bundle = bundleText();
  const gone = Object.keys(UNREACHED).filter((colour) => !bundle.includes(hexOf(colour)));
  expect(gone, "these allowlisted colours are not in the editors' code any more: the rules for them are dead, change or drop them").toEqual([]);
});
