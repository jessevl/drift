/**
 * @file photo-helpers.ts
 * @description Helpers for the Photos end-to-end tests: a fresh workspace for the seed user with dated pictures of different shapes (real PNGs, so the thumbnail job gives them sizes), favourites, and one video, so the timeline is deterministic whatever the seeded workspace holds.
 * Used by: photos.spec.ts.
 */
import { deflateSync } from "node:zlib";
import { expect, type Page } from "@playwright/test";
import { TIMEOUTS } from "./test-config";

export interface Session {
  token: string;
  workspace: string;
}

export async function session(page: Page): Promise<Session> {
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

export async function api<T = unknown>(
  page: Page,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  data?: unknown,
): Promise<T> {
  const { token } = await session(page);
  const response = await page.request.fetch(url, {
    method,
    headers: { Authorization: token },
    data: data as never,
  });
  expect(response.ok(), `${method} ${url}: ${await response.text()}`).toBe(
    true,
  );
  return (response.status() === 204 ? undefined : await response.json()) as T;
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let k = 0; k < 8; k++)
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/**
 * An `eXIf` chunk, a big-endian TIFF the server reads like the EXIF of a JPEG: a camera make (so the picture is not taken for a
 * screenshot, which is what a PNG without one is) and optionally a GPS position in a GPS IFD.
 */
function exifChunk(gps?: readonly [number, number]): Buffer {
  const dms = (value: number): number[] => {
    const abs = Math.abs(value);
    const deg = Math.floor(abs);
    const min = Math.floor((abs - deg) * 60);
    const sec = Math.round(((abs - deg) * 60 - min) * 60 * 100);
    return [deg, 1, min, 1, sec, 100];
  };
  const entries = gps ? 2 : 1;
  const header = Buffer.alloc(8);
  header.write("MM\x00\x2a", 0, "latin1");
  header.writeUInt32BE(8, 4);
  const ifd0 = Buffer.alloc(2 + entries * 12 + 4);
  ifd0.writeUInt16BE(entries, 0);
  const makeAt = 8 + ifd0.length;
  const make = Buffer.from("Drift\0\0\0", "latin1"); // 6 bytes of text, padded to 8
  ifd0.writeUInt16BE(0x010f, 2); // Make
  ifd0.writeUInt16BE(2, 4);
  ifd0.writeUInt32BE(6, 6);
  ifd0.writeUInt32BE(makeAt, 10);
  const gpsAt = makeAt + make.length;
  if (!gps) return chunk("eXIf", Buffer.concat([header, ifd0, make]));

  ifd0.writeUInt16BE(0x8825, 14); // GPS IFD pointer
  ifd0.writeUInt16BE(4, 16);
  ifd0.writeUInt32BE(1, 18);
  ifd0.writeUInt32BE(gpsAt, 22);
  const gpsIfd = Buffer.alloc(2 + 4 * 12 + 4);
  gpsIfd.writeUInt16BE(4, 0);
  const dataAt = gpsAt + gpsIfd.length;
  const rational = (value: number): Buffer => {
    const out = Buffer.alloc(24);
    dms(value).forEach((n, i) => out.writeUInt32BE(n, i * 4));
    return out;
  };
  const entry = (
    i: number,
    tag: number,
    type: number,
    count: number,
    value: Buffer | number,
  ): void => {
    const at = 2 + i * 12;
    gpsIfd.writeUInt16BE(tag, at);
    gpsIfd.writeUInt16BE(type, at + 2);
    gpsIfd.writeUInt32BE(count, at + 4);
    if (typeof value === "number") gpsIfd.writeUInt32BE(value, at + 8);
    else value.copy(gpsIfd, at + 8);
  };
  const [lat, lon] = gps;
  entry(0, 1, 2, 2, Buffer.from(lat >= 0 ? "N\0" : "S\0", "latin1"));
  entry(1, 2, 5, 3, dataAt);
  entry(2, 3, 2, 2, Buffer.from(lon >= 0 ? "E\0" : "W\0", "latin1"));
  entry(3, 4, 5, 3, dataAt + 24);
  return chunk(
    "eXIf",
    Buffer.concat([header, ifd0, make, gpsIfd, rational(lat), rational(lon)]),
  );
}

/** A real PNG of the given size; the colors depend on `seed`, so each has its own hash, thumbnail and look. A camera make (and a position, with `gps`) adds the EXIF chunk that carries them. */
export function png(
  seed: number,
  width: number,
  height: number,
  exif?: { gps?: readonly [number, number] },
  /** An invisible text chunk, so two pictures that look the same can still be different files. */
  tag?: string,
): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB
  const hue = (seed * 47) % 360;
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) {
      const t = (x / width + y / height) / 2;
      const stripe = ((x >> 3) + (y >> 3)) % 2 ? 24 : 0;
      const base = [
        Math.floor(hue * 0.7 + t * 90 + stripe) & 255,
        Math.floor(120 + hue * 0.3 + t * 60 + stripe) & 255,
        Math.floor(200 - hue * 0.4 - t * 100 + stripe) & 255,
      ];
      row.set([base[0] ?? 0, base[1] ?? 0, base[2] ?? 0], 1 + x * 3);
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    ...(exif ? [exifChunk(exif.gps)] : []),
    ...(tag ? [chunk("tEXt", Buffer.from(`Comment\0${tag}`, "latin1"))] : []),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Widths and heights that cycle through landscape, portrait, square and wide. */
const SHAPES: ReadonlyArray<readonly [number, number]> = [
  [96, 64],
  [64, 96],
  [80, 80],
  [112, 64],
  [96, 72],
  [72, 96],
];

export interface PhotoSpec {
  name: string;
  /** UTC capture time. */
  takenAt: string;
  starred?: boolean;
  video?: boolean;
  /** Latitude and longitude written into the picture (the extraction job reads them). */
  gps?: readonly [number, number];
  /** Written with a camera make, so the picture is not a screenshot (a PNG without one is). A position implies it. */
  camera?: boolean;
}

/** The timeline the Photos tests look at: a busy day, a second day, a September, a March a year earlier, and a 2023 June. */
export function timelineSpec(): PhotoSpec[] {
  const day = (
    date: string,
    count: number,
    prefix: string,
    starred: number[] = [],
  ): PhotoSpec[] =>
    Array.from({ length: count }, (_, i) => ({
      name: `${prefix}-${String(i + 1).padStart(2, "0")}.png`,
      takenAt: `${date} ${String(18 - i).padStart(2, "0")}:00:00.000Z`,
      starred: starred.includes(i),
    }));
  return [
    ...day("2026-10-12", 9, "lisbon", [1, 4]),
    { name: "tram.mp4", takenAt: "2026-10-12 08:30:00.000Z", video: true },
    ...day("2026-10-11", 5, "sintra"),
    ...day("2026-09-20", 3, "harvest"),
    ...day("2026-09-02", 2, "market"),
    ...day("2025-03-14", 3, "spring"),
    ...day("2023-06-21", 2, "solstice"),
  ];
}

/** Creates a workspace of the signed-in user holding the pictures, makes it the current one, and returns its id. */
export async function createPhotoWorkspace(
  page: Page,
  photos: PhotoSpec[],
  /** Makes every picture a different file from the same picture of another workspace (the jobs work per blob), without changing how it looks. */
  salt = 0,
): Promise<string> {
  await page.goto("/");
  await expect(
    page.getByRole("navigation", { name: "Views" }).first(),
  ).toBeVisible({ timeout: TIMEOUTS.login });
  const workspace = await api<{ id: string }>(
    page,
    "POST",
    "/api/collections/workspaces/records",
    { name: "E2E Photos" },
  );
  await page.evaluate((id) => {
    const stored = JSON.parse(
      localStorage.getItem("drift-workspace") ?? "{}",
    ) as { state?: Record<string, unknown>; version?: number };
    localStorage.setItem(
      "drift-workspace",
      JSON.stringify({
        ...stored,
        state: { ...stored.state, currentWorkspaceId: id },
      }),
    );
  }, workspace.id);

  const { token } = await session(page);
  // Photos shows the root folder named Photos by default, so the pictures go there.
  const library = await api<{ id: string }>(page, "POST", "/api/collections/items/records", {
    workspace: workspace.id,
    parent: "",
    name: "Photos",
    type: "folder",
  });
  for (const [i, photo] of photos.entries()) {
    const [w, h] = SHAPES[i % SHAPES.length] ?? [96, 64];
    const response = await page.request.post("/api/uploads/batch", {
      headers: { Authorization: token },
      multipart: {
        workspace: workspace.id,
        parent: library.id,
        conflict: "suffix",
        file: photo.video
          ? {
              name: photo.name,
              mimeType: "video/mp4",
              buffer: Buffer.from("not really a movie"),
            }
          : {
              name: photo.name,
              mimeType: "image/png",
              buffer: png(
                i + 1,
                w,
                h,
                photo.gps || photo.camera ? { gps: photo.gps } : undefined,
                salt ? `run-${salt}` : undefined,
              ),
            },
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const body = (await response.json()) as {
      results: Array<{ item: string }>;
    };
    const id = body.results[0]?.item ?? "";
    // One picture at a time: the thumbnail job writes the size, and a job that runs before its item exists would miss it.
    if (!photo.video) {
      await expect
        .poll(
          async () => {
            const record = await api<{ meta?: { width?: number } | null }>(
              page,
              "GET",
              `/api/collections/items/records/${id}`,
            );
            const width = record.meta?.width ?? 0;
            return width;
          },
          { timeout: 40_000, message: `size of ${photo.name}` },
        )
        .toBeGreaterThan(0);
    } else await page.waitForTimeout(500);
    // After the jobs: a record save writes the whole row, so saving while a job writes would undo the job.
    await api(page, "PATCH", `/api/collections/items/records/${id}`, {
      takenAt: photo.takenAt,
    });
    if (photo.starred)
      await api(page, "POST", `/api/items/${id}/state`, { starred: true });
  }
  // The thumbnail job writes each picture's size; the layout needs it.
  await expect
    .poll(
      async () => {
        const page1 = await api<{
          items: Array<{ mime: string; meta?: { width?: number } }>;
        }>(page, "GET", `/api/media?workspace=${workspace.id}&limit=500`);
        const missing = page1.items.filter(
          (item) => item.mime.startsWith("image/") && !item.meta?.width,
        );
        return missing.length;
      },
      { timeout: 60_000 },
    )
    .toBe(0);
  return workspace.id;
}

/** Opens Photos for the workspace and waits for the first rows. */
export async function openPhotos(
  page: Page,
  path = "/drive/photos",
): Promise<void> {
  await page.goto(path);
  await expect(page.getByTestId("photos-view")).toBeVisible({
    timeout: TIMEOUTS.login,
  });
  await expect(page.getByTestId("photo-tile").first()).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
}

const tools = (page: Page) => page.locator("[data-docked-bar]").getByRole("toolbar", { name: "Tools" });

/** The Group pill in the docked bar, which names the grouping level (Years, Months, Days, All). */
const groupPill = (page: Page) => tools(page).getByRole("button", { name: /^Group/ });

/** Moves the grouping to a level through the Group pill's menu. */
export async function pickZoom(page: Page, name: string): Promise<void> {
  await groupPill(page).click();
  await page.getByRole("menu", { name: "Zoom level" }).getByRole("menuitemradio", { name, exact: true }).click();
}

/** Expects the Group pill to name this level. */
export async function expectZoom(page: Page, name: string): Promise<void> {
  await expect(groupPill(page)).toContainText(name);
}

/** Opens the Filter menu in the docked bar and picks a filter. */
export async function pickFilter(page: Page, name: string): Promise<void> {
  await tools(page).getByRole("button", { name: "Filter" }).click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
}

/** The status line at the bottom left of the stage. */
export const statusLine = (page: Page) => page.getByLabel("Status");
