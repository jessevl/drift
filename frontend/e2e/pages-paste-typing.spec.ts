/**
 * @file pages-paste-typing.spec.ts
 * @description After a paste (web HTML, Markdown, several blocks) the caret is at the end of what was pasted, the next paste lands after it, and keys typed straight after the paste (0, 15, 25 ms per key, also with the CPU slowed 4x) land there in order, none lost. Each test chains 20 paste-and-type rounds on one page.
 */
import { expect, test, type Page } from "@playwright/test";
import { cleanUp, docOf, expectCaretInBlock, openPage, uniqueToken, waitForCaretInBlock } from "./page-helpers";

type Block = { type: string; meta: { order: number }; value: Array<{ children?: Array<{ text?: string }> }> };

async function blocks(page: Page, id: string): Promise<Array<[string, string]>> {
  const doc = await docOf(page, id);
  const all = (doc ? (JSON.parse(doc) as Record<string, Block> | null) : null) ?? {};
  return Object.values(all)
    .sort((a, b) => a.meta.order - b.meta.order)
    .map((block) => [block.type, block.value.flatMap((node) => node.children ?? []).map((leaf) => leaf.text ?? "").join("")]);
}

/** Fires a paste at the focused element the way the browser does. */
async function paste(page: Page, data: { html?: string; text?: string }): Promise<void> {
  await page.evaluate((payload) => {
    const transfer = new DataTransfer();
    if (payload.html) transfer.setData("text/html", payload.html);
    if (payload.text) transfer.setData("text/plain", payload.text);
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, data);
}

let token = "";
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

const ROUNDS = Number(process.env.PASTE_ROUNDS ?? 20);
type Kind = "html" | "markdown" | "list";
const KINDS: Kind[] = ["html", "markdown", "list"];

/** What one round pastes and the blocks it should make (the typed text ends the last one). */
function round(kind: Kind, i: number): { data: { html?: string; text?: string }; make: (typed: string) => Array<[string, string]> } {
  if (kind === "html") {
    return {
      data: { html: `<h2>Web head ${i}</h2><p>Web body ${i}</p>`, text: `Web head ${i}\nWeb body ${i}` },
      make: (typed) => [["HeadingTwo", `Web head ${i}`], ["Paragraph", `Web body ${i}${typed}`]],
    };
  }
  if (kind === "markdown") {
    return {
      data: { text: `## MD head ${i}\n\nMD **bold** ${i}` },
      make: (typed) => [["HeadingTwo", `MD head ${i}`], ["Paragraph", `MD bold ${i}${typed}`]],
    };
  }
  return {
    data: { html: `<ul><li>One ${i}</li><li>Two ${i}</li><li>Three ${i}</li></ul>` },
    make: (typed) => [["BulletedList", `One ${i}`], ["BulletedList", `Two ${i}`], ["BulletedList", `Three ${i}${typed}`]],
  };
}

for (const slow of [false, true]) {
  for (const delay of [0, 15, 25]) {
    for (const kind of KINDS) {
      test(`${kind} paste, ${ROUNDS} rounds at ${delay} ms per key${slow ? ", CPU 4x slower" : ""}`, async ({ page }) => {
        test.setTimeout(240_000);
        const id = await openPage(page, `Paste ${kind} ${delay}${slow ? "s" : ""} ${token}`);
        await page.getByTestId("page-editor-trailing-space").click();
        await expectCaretInBlock(page);
        await page.keyboard.type("Top line");
        await page.keyboard.press("Enter");
        await expect(page.getByText("Synced")).toBeVisible();
        if (slow) await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: 4 });
        const expected: Array<[string, string]> = [["Paragraph", "Top line"]];
        for (let i = 0; i < ROUNDS; i++) {
          const typed = `k${i}`;
          const made = round(kind, i);
          // A person needs a moment between Enter and the next Ctrl+V.
          await page.waitForTimeout(120);
          await waitForCaretInBlock(page, 10_000);
          await paste(page, made.data);
          await page.keyboard.type(typed, { delay });
          // The next round starts the way a writer would: Enter after the pasted content.
          await page.keyboard.press("Enter");
          expected.push(...made.make(typed));
        }
        // A paste into the empty line left by Enter replaces that line, so only the last Enter leaves an empty paragraph.
        expected.push([kind === "list" ? "BulletedList" : "Paragraph", ""]);
        if (slow) await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: 1 });
        await expect
          .poll(async () => {
            const got = await blocks(page, id);
            const at = expected.findIndex((entry, index) => got[index]?.[0] !== entry[0] || got[index]?.[1] !== entry[1]);
            return at < 0 && got.length === expected.length ? "ok" : `first difference at block ${at} (round ${Math.floor((at - 1) / (kind === "list" ? 3 : 2))}): expected ${JSON.stringify(expected.slice(at, at + 3))} got ${JSON.stringify(got.slice(at, at + 3))}`;
          }, { timeout: 30_000 })
          .toBe("ok");
      });
    }
  }
}
