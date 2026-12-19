/**
 * @file ai-fake-compass.ts
 * @description A fake Compass for the AI panel's specs, so CI covers them without a model: it lists its tasks and answers each
 * text task at once (one delta, then the answer, in Compass's stream format); the owner (the backend's first account) points the server
 * at it in Settings › Compass (`connect`), and back with "". Also `hold`: one finger held down until a check passes, as a phone sends it.
 * Used by: page-editor-ai-ways.spec.
 */
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { expect, type Page } from "@playwright/test";
import { session } from "./page-helpers";
import { SEED_STATE } from "./ports";

export const ALL_TASKS = ["rewrite", "summary", "translate", "continue", "reshape"];

/** A Compass that answers each text task at once: one delta, then the answer, as Compass streams them. */
export function fakeCompass(): { server: Server; tasks: string[] } {
  const state = { tasks: [...ALL_TASKS] };
  const answer = (task: string, input: Record<string, unknown>): unknown => {
    const blocks = Array.isArray(input.blocks) ? input.blocks.map(String) : [];
    switch (task) {
      case "rewrite":
        return { blocks: input.mode === "summarize" ? ["Ovens compared."] : blocks.map((b) => `${b.split(" ").slice(0, 4).join(" ").replace(/\.$/, "")}.`) };
      case "translate":
        return { text: String(input.text).split("\n\n").map((p) => `NL ${p}`).join("\n\n"), from: "en" };
      case "summary":
        return { lang: "en", dek: "Three ovens were compared.", points: ["The Bosch has steam.", "The AEG is cheapest."], topics: [] };
      case "continue":
        return { text: "Next we choose the tiles." };
      case "reshape":
        return input.to === "table" ? { rows: [["Oven", "Price"], ["Bosch", "899 euros"], ["AEG", "749 euros"]] } : { items: ["Compare the Bosch", "Ask Anna about the cat"] };
    }
    return null;
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
    req.on("end", () => {
      if (req.url === "/v1/capabilities") {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ version: "fake", device: "cpu", models: { text: "fake-model" }, tasks: state.tasks, vision: false, embed: {}, faces: false, loading: [] }));
        return;
      }
      const task = req.url?.startsWith("/v1/text/") ? req.url.slice(9) : "";
      const output = state.tasks.includes(task) ? answer(task, ((JSON.parse(raw || "{}") as { input?: Record<string, unknown> }).input ?? {})) : null;
      if (!output) {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: { code: "not_found", message: "no such task" } }));
        return;
      }
      res.setHeader("Content-Type", "text/event-stream");
      res.write(`event: delta\ndata: ${JSON.stringify({ text: "Writing" })}\n\n`);
      res.end(`event: done\ndata: ${JSON.stringify({ task, model: "fake-model", output })}\n\n`);
    });
  });
  return { server, tasks: state.tasks };
}

/** The server owner's token: the first account of the backend, the demo user, or on the first backend the seed user (signed in by global.setup). */
async function ownerAuth(page: Page): Promise<string> {
  const { token } = await session(page);
  if ((await page.request.get("/api/compass/settings", { headers: { Authorization: token } })).ok()) return token;
  const state = JSON.parse(readFileSync(SEED_STATE, "utf8")) as { origins: Array<{ localStorage: Array<{ name: string; value: string }> }> };
  const auth = state.origins.flatMap((origin) => origin.localStorage).find((entry) => entry.name === "drift-auth")?.value ?? "{}";
  return (JSON.parse(auth) as { token?: string }).token ?? "";
}

/** Points the server at the fake (or at nothing with ""), as the owner does in Settings › Compass. */
export async function connect(page: Page, url: string): Promise<void> {
  const auth = await ownerAuth(page);
  const response = await page.request.put("/api/compass/settings", { headers: { Authorization: auth }, data: { url, token: url ? "fake-token" : "" } });
  expect(response.ok(), await response.text()).toBe(true);
}


/** Holds one finger at (x, y) until `until` is done, then lifts it (Chrome's touch events, as a phone sends them). */
export async function hold(page: Page, x: number, y: number, until: () => Promise<unknown>): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  try {
    await until();
  } finally {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  }
}
