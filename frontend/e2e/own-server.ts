/**
 * @file own-server.ts
 * @description A backend of a test's own, for the tests that need a second signed-in person: the shared e2e backends refuse sign-ups (as a real server does), so a test that needs "Sam" starts one more server on a free port with registration open and the demo user, and stops it when it is done. It serves the production build in frontend/dist.
 *
 * Used by: tasks-timeline-and-lists.spec.ts, two-people.ts, page-versions.spec.ts.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TEST_USER } from "./test-config";

export interface OwnServer {
  url: string;
  stop: () => Promise<void>;
}

async function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once("error", fail);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });
}

/** `env` adds to the server's environment (page-versions.spec.ts asks for DRIFT_DOC_SNAPSHOT_IDLE=2s, as the shared backends have). */
export async function startOwnServer(env: Record<string, string> = {}): Promise<OwnServer> {
  const port = await freePort();
  const data = mkdtempSync(join(tmpdir(), "drift-own-"));
  const child: ChildProcess = spawn(fileURLToPath(new URL("../../backend/drift", import.meta.url)), ["serve", `--http=127.0.0.1:${port}`, `--dir=${data}`], {
    env: { ...process.env, DRIFT_FRONTEND_DIR: fileURLToPath(new URL("../dist", import.meta.url)), DRIFT_DEMO: "1", DRIFT_DEMO_PASSWORD: TEST_USER.password, DRIFT_REGISTRATION_CLOSED: "false", ...env },
    stdio: "ignore",
  });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${url}/api/health`)).ok) break;
    } catch {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return {
    url,
    stop: async () => {
      child.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 300));
      rmSync(data, { recursive: true, force: true });
    },
  };
}
