/**
 * @file uploads.spec.ts
 * @description End-to-end tests of uploads against the real backend: dropping a folder of 30 files in three subfolders, a name conflict resolved with "keep both" and with "apply to all", a 200 MB upload interrupted by a network drop and resumed (checked by its SHA-256), a paused and resumed upload, and the budget of 5,000 small files with at most one folder event per 250 ms.
 *
 * A drop is simulated by dispatching a drop event whose `dataTransfer` holds the same FileSystemEntry shapes a browser makes, so the real folder traversal runs. Each test works in its own "Upload test ..." folder at the root of the demo workspace and removes it afterwards.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  createWriteStream,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { once } from "node:events";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";

test.describe.configure({ mode: "serial" });

interface Session {
  token: string;
  workspace: string;
}

async function session(page: Page): Promise<Session> {
  return page.evaluate(() => {
    const auth = JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as {
      token?: string;
    };
    const space = JSON.parse(
      localStorage.getItem("drift-workspace") ?? "{}",
    ) as { state?: { currentWorkspaceId?: string } };
    return {
      token: auth.token ?? "",
      workspace: space.state?.currentWorkspaceId ?? "",
    };
  });
}

interface Row {
  id: string;
  name: string;
  type: string;
  size: number;
  parent: string;
}

async function records(page: Page, filter: string): Promise<Row[]> {
  const { token } = await session(page);
  const response = await page.request.get("/api/collections/items/records", {
    headers: { Authorization: token },
    params: { filter, perPage: 500, fields: "id,name,type,size,parent" },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { items: Row[] }).items;
}

const children = (page: Page, folder: string) =>
  records(page, `parent = '${folder}' && deleted = ''`);

/** Makes a folder at the root and opens it, so the drive is "in" the folder the files go to. */
async function openWorkFolder(page: Page, name: string): Promise<string> {
  await openSignedIn(page, "/drive");
  const { token, workspace } = await session(page);
  const response = await page.request.post("/api/collections/items/records", {
    headers: { Authorization: token },
    data: { workspace, parent: "", name, type: "folder" },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const id = ((await response.json()) as { id: string }).id;
  await page.goto(`/drive/f/${id}`);
  await expect(page.getByRole("main")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  return id;
}

async function cleanUp(page: Page): Promise<void> {
  await openSignedIn(page, "/drive");
  const { token } = await session(page);
  const headers = { Authorization: token };
  for (const item of await records(
    page,
    "name ~ 'Upload test ' && parent = '' && deleted = ''",
  ))
    await page.request.delete(`/api/items/${item.id}`, { headers });
  for (const item of await records(
    page,
    "name ~ 'Upload test ' && deleted != '' && deletedRoot = id",
  ))
    await page.request.delete(`/api/trash/${item.id}`, { headers });
}

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.context().setOffline(false);
  await cleanUp(page);
});

const tray = (page: Page): Locator =>
  page.getByRole("region", { name: "Uploads" });

/** Drops a tree of generated files on the stage. `tree` maps a folder path ("" for the top) to the files in it. */
async function dropTree(
  page: Page,
  root: string | null,
  tree: Record<string, Array<{ name: string; size: number }>>,
): Promise<void> {
  await page.evaluate(
    ({ root, tree }) => {
      const make = (name: string, size: number) => {
        const bytes = new Uint8Array(size);
        for (let i = 0; i < size; i += 4096)
          bytes[i] = (i / 4096 + name.length) % 251; // distinct, cheap content
        bytes.set(new TextEncoder().encode(name), 0);
        return new File([bytes], name);
      };
      const fileEntry = (name: string, size: number) => ({
        isFile: true,
        isDirectory: false,
        name,
        file: (ok: (f: File) => void) => ok(make(name, size)),
      });
      const dirEntry = (name: string, kids: unknown[]) => ({
        isFile: false,
        isDirectory: true,
        name,
        createReader: () => {
          let done = false;
          return {
            readEntries: (ok: (entries: unknown[]) => void) => {
              ok(done ? [] : kids);
              done = true;
            },
          };
        },
      });
      const dirs = new Map<string, unknown[]>();
      for (const [dir, files] of Object.entries(tree))
        dirs.set(
          dir,
          files.map((f) => fileEntry(f.name, f.size)),
        );
      const kids = [
        ...(dirs.get("") ?? []),
        ...[...dirs.entries()]
          .filter(([d]) => d !== "")
          .map(([d, inside]) => dirEntry(d, inside)),
      ];
      // A named root is a dropped folder; without one the files are dropped loose, straight into the open folder.
      const entries = root === null ? kids : [dirEntry(root, kids)];
      const transfer = {
        types: ["Files"],
        items: entries.map((entry) => ({
          kind: "file",
          webkitGetAsEntry: () => entry,
        })),
        files: [],
        dropEffect: "none",
      };
      const target = document.querySelector("main#main") as HTMLElement;
      for (const type of ["dragenter", "dragover", "drop"]) {
        const event = new DragEvent(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, "dataTransfer", { value: transfer });
        target.dispatchEvent(event);
      }
    },
    { root, tree },
  );
}

/** Chooses files in the create menu's "Upload files" chooser. */
async function uploadFiles(
  page: Page,
  files: Array<string | { name: string; mimeType: string; buffer: Buffer }>,
): Promise<void> {
  await page.getByRole("button", { name: "More create options" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("create-panel").getByRole("button", { name: "Upload files" }).click();
  const target = await chooser;
  // setFiles takes paths or payloads, not a mix of the two.
  const paths = files.filter((f): f is string => typeof f === "string");
  const payloads = files.filter((f): f is Exclude<typeof f, string> => typeof f !== "string");
  await target.setFiles(paths.length > 0 ? paths : payloads);
}

const text = (name: string, content: string) => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(content),
});

test.describe("Folders", () => {
  test("dropping a folder of 30 files in 3 subfolders recreates the structure and lands every file", async ({
    page,
  }) => {
    const work = await openWorkFolder(page, "Upload test tree");
    const sub = (n: number) =>
      Array.from({ length: 10 }, (_, i) => ({
        name: `file-${n}-${i}.txt`,
        size: 1000 + i,
      }));
    await dropTree(page, "Holiday", {
      alpha: sub(1),
      beta: sub(2),
      gamma: sub(3),
    });

    await expect(
      tray(page).getByRole("heading", { name: "Uploaded 30 files" }),
    ).toBeVisible({ timeout: 30_000 });

    const top = await children(page, work);
    expect(top.map((r) => `${r.name}:${r.type}`)).toEqual(["Holiday:folder"]);
    const holiday = top[0]?.id ?? "";
    const subfolders = (await children(page, holiday)).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    expect(subfolders.map((r) => r.name)).toEqual(["alpha", "beta", "gamma"]);
    for (const folder of subfolders) {
      const files = await children(page, folder.id);
      expect(files).toHaveLength(10);
      expect(files.every((f) => f.type === "file" && f.size >= 1000)).toBe(
        true,
      );
    }

    // The folder is on screen without a reload.
    await expect(
      page.getByRole("row", { name: /Select Holiday/ }),
    ).toBeVisible();
  });

  test('"Upload folder" keeps the folder structure too', async ({ page }) => {
    const work = await openWorkFolder(page, "Upload test folder input");
    const dir = mkdtempSync(path.join(tmpdir(), "drift-e2e-"));
    try {
      mkdirSync(path.join(dir, "Docs", "Deep"), { recursive: true });
      writeFileSync(path.join(dir, "Docs", "a.txt"), "a");
      writeFileSync(path.join(dir, "Docs", "Deep", "b.txt"), "b");

      await page.getByRole("button", { name: "More create options" }).click();
      const chooser = page.waitForEvent("filechooser");
      await page.getByTestId("create-panel").getByRole("button", { name: "Upload folder" }).click();
      await (await chooser).setFiles(path.join(dir, "Docs"));
      await expect(
        tray(page).getByRole("heading", { name: "Uploaded 2 files" }),
      ).toBeVisible({ timeout: 20_000 });

      const docs = (await children(page, work))[0];
      expect(docs?.name).toBe("Docs");
      const inside = await children(page, docs?.id ?? "");
      expect(inside.map((r) => r.name).sort()).toEqual(["Deep", "a.txt"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test.describe("Name conflicts", () => {
  test('"keep both" gives Name (2).ext, and replace adds a version', async ({
    page,
  }) => {
    const work = await openWorkFolder(page, "Upload test conflict");
    await uploadFiles(page, [text("report.txt", "first")]);
    await expect(
      tray(page).getByRole("heading", { name: "Uploaded 1 file" }),
    ).toBeVisible({ timeout: 20_000 });

    await uploadFiles(page, [text("report.txt", "second")]);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("report.txt");
    await dialog.getByRole("button", { name: "Keep both" }).click();
    await expect(
      tray(page).getByRole("heading", { name: /Uploaded 2 files|Uploading/ }),
    ).toBeVisible();
    await expect
      .poll(
        async () => (await children(page, work)).map((r) => r.name).sort(),
        { timeout: 20_000 },
      )
      .toEqual(["report (2).txt", "report.txt"]);

    // Replace: the same name again, answered in the tray row.
    await uploadFiles(page, [text("report.txt", "third, and longer")]);
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Replace" }).click();
    await expect
      .poll(
        async () =>
          (await children(page, work)).find((r) => r.name === "report.txt")
            ?.size,
        { timeout: 20_000 },
      )
      .toBe("third, and longer".length);
    expect(await children(page, work)).toHaveLength(2);
    const { token } = await session(page);
    const original = (await children(page, work)).find(
      (r) => r.name === "report.txt",
    );
    const versions = await page.request.get(
      "/api/collections/file_versions/records",
      {
        headers: { Authorization: token },
        params: { filter: `item = '${original?.id}'` },
      },
    );
    expect(((await versions.json()) as { totalItems: number }).totalItems).toBe(
      2,
    );
  });

  test('"apply to all" settles every conflict of a pick', async ({ page }) => {
    const work = await openWorkFolder(page, "Upload test apply all");
    await uploadFiles(page, [
      text("a.txt", "1"),
      text("b.txt", "2"),
      text("c.txt", "3"),
    ]);
    await expect(
      tray(page).getByRole("heading", { name: "Uploaded 3 files" }),
    ).toBeVisible({ timeout: 20_000 });

    await uploadFiles(page, [
      text("a.txt", "x"),
      text("b.txt", "y"),
      text("c.txt", "z"),
    ]);
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/Apply to all/).check();
    await dialog.getByRole("button", { name: "Skip" }).click();
    await expect(dialog).toBeHidden();
    // The tray still lists the first three; the second three were skipped together.
    await expect(
      tray(page).getByRole("heading", { name: "Uploaded 3 files" }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(
      tray(page).getByText("Skipped, the existing file was kept"),
    ).toHaveCount(3);
    await expect(tray(page).getByTestId("upload-left")).toHaveText("3 skipped");
    expect(await children(page, work)).toHaveLength(3);
  });
});

/** Writes `bytes` of random data to a file and returns its SHA-256, without holding it in memory. */
async function makeBigFile(file: string, bytes: number): Promise<string> {
  const hash = createHash("sha256");
  const out = createWriteStream(file);
  const chunk = 8 * 1024 * 1024;
  for (let written = 0; written < bytes; written += chunk) {
    const part = randomBytes(Math.min(chunk, bytes - written));
    hash.update(part);
    if (!out.write(part)) await once(out, "drain");
  }
  out.end();
  await once(out, "finish");
  return hash.digest("hex");
}

test.describe("Big files", () => {
  test.setTimeout(180_000);

  test("a 200 MB upload interrupted by a network drop resumes and completes with the right checksum", async ({
    page,
    context,
  }) => {
    const work = await openWorkFolder(page, "Upload test big");
    const dir = mkdtempSync(path.join(tmpdir(), "drift-e2e-big-"));
    try {
      const file = path.join(dir, "big-e2e.bin");
      const sha = await makeBigFile(file, 200 * 1024 * 1024);

      // Chunks arrive fast on localhost; slow them down so there is time to pull the plug mid-way.
      await page.route("**/api/uploads/*", async (route) => {
        if (route.request().method() === "PATCH")
          await new Promise((resolve) => setTimeout(resolve, 400));
        await route.continue();
      });
      await uploadFiles(page, [file]);

      const bar = tray(page).getByRole("progressbar", {
        name: "Uploading big-e2e.bin",
      });
      await expect
        .poll(async () => Number(await bar.getAttribute("aria-valuenow")), {
          timeout: 60_000,
        })
        .toBeGreaterThanOrEqual(20);
      await context.setOffline(true);
      await expect(tray(page).getByTestId("upload-row")).toHaveAttribute(
        "data-status",
        "offline",
        { timeout: 10_000 },
      );
      const stalled = Number(await bar.getAttribute("aria-valuenow"));
      expect(stalled).toBeLessThan(100);
      await page.waitForTimeout(1500);

      await context.setOffline(false);
      await expect(
        tray(page).getByRole("heading", { name: "Uploaded 1 file" }),
      ).toBeVisible({ timeout: 120_000 });

      const [item] = await children(page, work);
      expect(item).toMatchObject({
        name: "big-e2e.bin",
        type: "file",
        size: 200 * 1024 * 1024,
      });
      // The server names a blob by the SHA-256 of what it received: a row under the local hash means the bytes are identical.
      const { token } = await session(page);
      const blobs = await page.request.get("/api/collections/blobs/records", {
        headers: { Authorization: token },
        params: { filter: `sha256 = '${sha}'` },
      });
      const found = (await blobs.json()) as {
        totalItems: number;
        items: Array<{ size: number }>;
      };
      expect(found.totalItems).toBe(1);
      expect(found.items[0]?.size).toBe(200 * 1024 * 1024);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a running upload can be paused and resumed from the tray", async ({
    page,
  }) => {
    await openWorkFolder(page, "Upload test pause");
    const dir = mkdtempSync(path.join(tmpdir(), "drift-e2e-pause-"));
    try {
      const file = path.join(dir, "pausable.bin");
      await makeBigFile(file, 48 * 1024 * 1024);
      await page.route("**/api/uploads/*", async (route) => {
        if (route.request().method() === "PATCH")
          await new Promise((resolve) => setTimeout(resolve, 300));
        await route.continue();
      });
      await uploadFiles(page, [file]);
      await expect(tray(page).getByTestId("upload-row")).toHaveAttribute(
        "data-status",
        "uploading",
        { timeout: 20_000 },
      );

      await tray(page).getByRole("button", { name: "Pause all" }).click();
      await expect(tray(page).getByTestId("upload-row")).toHaveAttribute(
        "data-status",
        "paused",
      );
      await expect(tray(page).getByRole("heading")).toContainText("Paused");

      await tray(page).getByRole("button", { name: "Resume all" }).click();
      await expect(
        tray(page).getByRole("heading", { name: "Uploaded 1 file" }),
      ).toBeVisible({ timeout: 60_000 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test.describe("Budget", () => {
  test.setTimeout(180_000);

  test("5,000 files of 50 KB upload in under 60 s, and other tabs get at most one folder event per 250 ms", async ({
    page,
    context,
  }) => {
    const work = await openWorkFolder(page, "Upload test budget");
    const { token } = await session(page);

    // A second tab listens to the folder's realtime topic.
    const watcher = await context.newPage();
    await openSignedIn(watcher, "/drive");
    await watcher.evaluate(
      ({ topic: plain, token }) => {
        // The client library always sends an options suffix, and the server matches on the topic before it.
        const topic = `${plain}?options=%7B%7D`;
        const times: number[] = [];
        (window as unknown as { folderEvents: number[] }).folderEvents = times;
        const source = new EventSource("/api/realtime");
        source.addEventListener("PB_CONNECT", (event) => {
          const clientId = (event as MessageEvent).lastEventId;
          void fetch("/api/realtime", {
            method: "POST",
            headers: {
              Authorization: token,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ clientId, subscriptions: [topic] }),
          });
        });
        source.addEventListener(topic, () => times.push(performance.now()));
      },
      { topic: `folders/${work}`, token },
    );
    await watcher.waitForTimeout(500);

    const files = Array.from({ length: 5000 }, (_, i) => ({
      name: `f${String(i).padStart(4, "0")}.dat`,
      size: 50 * 1024,
    }));
    const started = Date.now();
    await dropTree(page, null, { "": files });
    await expect(
      tray(page).getByRole("heading", { name: /Uploaded 5\D?000 files/ }),
    ).toBeVisible({ timeout: 120_000 });
    const seconds = (Date.now() - started) / 1000;
    console.log(`5,000 files uploaded in ${seconds.toFixed(1)} s`);
    expect(seconds).toBeLessThan(60);

    const total = await page.request.get("/api/collections/items/records", {
      headers: { Authorization: token },
      params: { filter: `parent = '${work}' && deleted = ''`, perPage: 1 },
    });
    expect(((await total.json()) as { totalItems: number }).totalItems).toBe(
      5000,
    );

    // Folder events reach the other tab at most every 250 ms (see below).
    await watcher.waitForTimeout(600);
    const times = await watcher.evaluate(
      () => (window as unknown as { folderEvents: number[] }).folderEvents,
    );
    console.log(`the other tab received ${times.length} folder events`);
    expect(times.length).toBeGreaterThan(3); // the listener works, so "at most" is not met by silence
    // The server sends on a 250 ms tick. A busy tab can receive two neighbours close together, so the rate is checked over
    // windows of one second (at most 4 ticks, plus one for the edge) rather than between each pair.
    for (let i = 0; i < times.length; i++) {
      const inWindow = times.filter(
        (t) => t >= (times[i] ?? 0) && t < (times[i] ?? 0) + 1000,
      ).length;
      expect(inWindow).toBeLessThanOrEqual(5);
    }
    expect(times.length).toBeLessThanOrEqual(
      Math.ceil((seconds * 1000) / 250) + 4,
    );
    await watcher.close();
  });
});
