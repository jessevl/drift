/**
 * @file sample-drive-photos.mjs
 * @description Seeds a running Drift server through its HTTP API with files and photos: two people,
 * a family photo library with real pictures, EXIF dates, places and cameras, duplicates, bursts, videos, albums and
 * favourites, and a drive of client work and household papers with versions, tags, stars, a share link and a Trash.
 * Usage: node scripts/sample-drive-photos.mjs <port> (the server is started by sample-drive-photos.sh).
 * Used by: scripts/sample-drive-photos.sh.
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { exifSegment, stampMp4, withExif, rng } from "./sample-lib.mjs";
import { MEDIA_FILES, drivePlan, photoPlan } from "./sample-catalog.mjs";

const port = process.argv[2] ?? "8150";
const base = `http://127.0.0.1:${port}`;
const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, "..", "frontend", "e2e", "fixtures", "preview");
const cache = join(process.env.SAMPLE_PHOTO_CACHE ?? join(homedir(), ".cache", "drift-sample-photos"));
const PASSWORD = "sample-pass-1";
mkdirSync(cache, { recursive: true });
const started = Date.now();
const log = (text) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s] ${text}`);

async function call(token, method, path, body, raw) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(token ? { Authorization: token } : {}), ...(body && !raw ? { "content-type": "application/json" } : {}) },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
}

async function signIn(email) {
  const out = await call("", "POST", "/api/collections/users/auth-with-password", { identity: email, password: PASSWORD });
  return { token: out.token, id: out.record.id, workspace: out.record.defaultWorkspace };
}

/** Runs `work` over `list` with at most `limit` in flight. */
async function pool(list, limit, work) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) {
      const index = next++;
      await work(list[index], index);
    }
  });
  await Promise.all(lanes);
}

async function download(id, w, h) {
  const file = join(cache, `${id}_${w}x${h}.jpg`);
  if (existsSync(file)) return readFileSync(file);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const res = await fetch(`https://picsum.photos/id/${id}/${w}/${h}`, { redirect: "follow" });
    if (res.status === 404) return null;
    if (res.ok) {
      const bytes = Buffer.from(await res.arrayBuffer());
      writeFileSync(file, bytes);
      return bytes;
    }
    await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
  }
  throw new Error(`picsum ${id} ${w}x${h} failed`);
}

const MISSING = new Set([86, 97, 105, 138, 148, 150, 205, 207, 224, 226, 245, 246, 262, 285, 286, 298, 303, 332, 333, 346, 359, 394, 414, 422, 438, 462, 463, 470, 489, 540, 561, 578, 587, 589, 592, 595, 597, 601, 624, 632, 636, 644, 647, 673, 697, 706, 707, 708, 709, 710, 711, 712, 713, 714, 720, 725, 734, 745, 746, 747, 748, 749, 750, 751, 752, 753, 754, 759, 761, 762, 763, 771, 792, 801, 812, 843, 850, 854, 895, 897, 899, 917, 920, 934, 956, 963, 968, 1007, 1017, 1030, 1034, 1046, 1075, 1078]);

/** Uploads one file through the batch endpoint; returns the item id. */
async function upload(user, parentId, name, bytes, { modified, conflict = "suffix" } = {}) {
  const form = new FormData();
  form.append("workspace", user.ws);
  form.append("parent", parentId);
  form.append("conflict", conflict);
  if (modified) form.append("modified", String(modified));
  form.append("file", new Blob([bytes]), name);
  const res = await call(user.token, "POST", "/api/uploads/batch", undefined, form);
  const result = res.results?.[0];
  if (!result || result.status === "error") throw new Error(`upload ${name}: ${JSON.stringify(result)}`);
  return result.item;
}

async function main() {
  // People and workspace.
  const owner = await signIn("owner@example.test");
  await call(owner.token, "PATCH", `/api/collections/users/records/${owner.id}`, { name: "Ines de Vries" });
  const ws = owner.workspace;
  await call(owner.token, "PATCH", `/api/collections/workspaces/records/${ws}`, { name: "Home" });
  await call("", "POST", "/api/collections/users/records", { email: "sam@example.test", password: PASSWORD, passwordConfirm: PASSWORD, name: "Sam de Vries" });
  const sam = await signIn("sam@example.test");
  await call(owner.token, "POST", "/api/collections/workspace_members/records", { workspace: ws, user: sam.id, role: "member" });
  owner.ws = ws;
  sam.ws = ws;
  await call(sam.token, "PATCH", `/api/collections/users/records/${sam.id}`, { defaultWorkspace: ws }).catch(() => undefined);
  const users = { owner, sam };
  log("accounts and workspace ready");

  // Plans, then the pictures (replacing the few ids picsum does not have).
  const photo = photoPlan();
  const rand = rng(99);
  const pool1 = rand.shuffle(Array.from({ length: 1085 }, (_, i) => i).filter((i) => !MISSING.has(i)));
  let reserve = 0;
  const sources = new Map();
  await pool(photo.entries, 8, async (entry) => {
    for (;;) {
      const id = entry.picsum ?? pool1[reserve++];
      const bytes = await download(id, entry.w, entry.h);
      if (bytes) {
        entry.picsum = id;
        sources.set(entry, bytes);
        return;
      }
      entry.picsum = undefined;
    }
  });
  log(`${photo.entries.length} pictures ready`);
  for (const copy of photo.copies) {
    const bytes = copy.kind === "identical" ? sources.get(copy.of) : await download(copy.of.picsum, copy.w, copy.h);
    sources.set(copy, bytes);
  }

  // Folders.
  const drive = drivePlan();
  const dirs = new Set(["Photos/Albums", "Clients/Van Dijk Bakery", "Household"]);
  for (const e of [...photo.entries, ...photo.copies]) dirs.add(e.folder);
  for (const m of MEDIA_FILES) dirs.add(m.folder);
  for (const f of drive) dirs.add(f.dir);
  const ensured = await call(owner.token, "POST", "/api/folders/ensure", { workspace: ws, parent: "root", paths: [...dirs] });
  const folder = (path) => ensured.folders[path];
  log(`${dirs.size} folders ensured`);

  // Photos.
  const itemOf = new Map();
  const photoJobs = [...photo.entries, ...photo.copies];
  await pool(photoJobs, 6, async (entry) => {
    const bytes = sources.get(entry);
    const jpeg = withExif(bytes, exifSegment(entry.shot));
    const id = await upload(users[entry.by], folder(entry.folder), entry.name, jpeg, { modified: entry.utcMs });
    itemOf.set(entry, id);
  });
  log(`${photoJobs.length} photos uploaded`);
  await pool(MEDIA_FILES, 4, async (m) => {
    let bytes = readFileSync(join(fixtures, m.fixture));
    const [y, mo, d, h, mi] = m.date;
    const utc = Date.UTC(y, mo - 1, d, h - 1, mi);
    if (m.name.endsWith(".mp4")) bytes = stampMp4(bytes, utc);
    const id = await upload(owner, folder(m.folder), m.name, bytes, { modified: utc });
    itemOf.set(m, id);
  });
  log("videos and extra formats uploaded");

  // Drive files.
  const driveIds = new Map();
  const fixtureBytes = new Map();
  const bytesOf = (f) => {
    if (f.text !== undefined) return Buffer.from(f.text);
    if (!fixtureBytes.has(f.fixture)) fixtureBytes.set(f.fixture, readFileSync(join(fixtures, f.fixture)));
    return fixtureBytes.get(f.fixture);
  };
  await pool(drive, 8, async (f) => {
    driveIds.set(`${f.dir}/${f.name}`, await upload(users[f.by], folder(f.dir), f.name, bytesOf(f)));
  });
  log(`${drive.length} drive files uploaded`);
  const idOf = (path) => {
    const id = driveIds.get(path);
    if (!id) throw new Error(`no such seeded file ${path}`);
    return id;
  };

  // Versions: three files get two newer versions (one by Sam).
  const versioned = ["Clients/Van Dijk Bakery/Roof terrace/Meeting notes/Kickoff notes.md", "Clients/Studio Noord/Office fit-out/Meeting notes/Client call.md", "Clients/Harbour Hotel/Spa wing/Meeting notes/Site visit.txt"];
  for (const [i, path] of versioned.entries()) {
    const at = path.lastIndexOf("/");
    for (const round of [2, 3]) {
      const text = `Revision ${round} of ${path.slice(at + 1)}\nroof terrace budget updated, invoice sent, decisions ${"noted ".repeat(round * (i + 1))}\n`;
      await upload(round === 3 && i === 0 ? sam : owner, folder(path.slice(0, at)), path.slice(at + 1), Buffer.from(text), { conflict: "replace" });
    }
  }
  log("versions made");

  // Sam's changes: renames, a move, tags.
  const renames = [["Household/Receipts/Receipt glasses.jpg", "Receipt glasses Specsavers.jpg"], ["Household/School/Parent evening.md", "Parent evening March.md"], ["Clients/Studio Noord/Signage/Invoices/Hours.xlsx", "Hours signage.xlsx"], ["Household/Letters/Neighbours note.txt", "Note from the neighbours.txt"]];
  for (const [from, to] of renames) await call(sam.token, "PATCH", `/api/collections/items/records/${idOf(from)}`, { name: to });
  await call(sam.token, "POST", "/api/items/move", { ids: [idOf("Household/Receipts/Receipt dishwasher.pdf"), idOf("Household/Receipts/Receipt bike repair.pdf")], target: folder("Household/Taxes 2025"), conflict: "suffix" });
  for (const path of ["Household/School/Report card Nina 2025.pdf", "Household/Insurance/Home insurance policy.pdf"]) await call(sam.token, "PATCH", `/api/collections/items/records/${idOf(path)}`, { tags: ["urgent"] });
  log("Sam's changes done");

  // Tags (about 20), stars (about 10), the share link and the Trash.
  const tagged = [
    ...[...driveIds.keys()].filter((p) => /Invoices\/Invoice 2025\.pdf$/.test(p)).slice(0, 6).map((p) => [p, ["client", "tax"]]),
    ...[...driveIds.keys()].filter((p) => /Contracts\/Signed agreement\.pdf$/.test(p)).slice(0, 5).map((p) => [p, ["client", "urgent"]]),
    ...[...driveIds.keys()].filter((p) => /^Household\/Taxes 2025\/(Tax return|Annual|Mortgage|Deductions)/.test(p)).slice(0, 5).map((p) => [p, ["tax"]]),
    ["Household/Insurance/Car insurance policy 2026.pdf", ["urgent"]],
    ["Household/IDs/ID card scan.pdf", ["urgent"]],
    ["Household/Letters/Letter from municipality.pdf", ["urgent"]],
  ];
  for (const [path, tags] of tagged) await call(owner.token, "PATCH", `/api/collections/items/records/${idOf(path)}`, { tags });
  const starred = ["Household/Insurance/Car insurance policy 2026.pdf", "Household/IDs/ID card scan.pdf", "Household/IDs/Passport Ines.jpg", "Household/Letters/Energy contract.pdf", "Clients/Van Dijk Bakery/Roof terrace/Contracts/Signed agreement.pdf", "Clients/Studio Noord/Office fit-out/Renders/Render view.png", "Clients/Harbour Hotel/Spa wing/Invoices/Invoice 2026.pdf", "Music/Jazz/01 Blue Hour 1.mp3"];
  for (const path of starred) await call(owner.token, "POST", `/api/items/${idOf(path)}/state`, { starred: true });
  for (const dir of ["Clients/Van Dijk Bakery", "Household"]) await call(owner.token, "POST", `/api/items/${folder(dir)}/state`, { starred: true });
  await call(sam.token, "POST", `/api/items/${idOf("Household/School/School calendar 2026.pdf")}/state`, { starred: true });
  const share = await call(owner.token, "POST", `/api/items/${folder("Clients/Van Dijk Bakery")}/shares`, { allowDownload: true });
  const trashed = [["owner", "Archive/2019/Old projects 2019.zip"], ["owner", "Archive/2019/Scan notes.txt"], ["owner", "Archive/2020/Budget 2019.xlsx"], ["sam", "Household/Receipts/Receipt supermarket.png"], ["sam", "Household/Receipts/Receipt school books.pdf"], ["sam", "Household/School/Lunch menu.pdf"]];
  for (const [who, path] of trashed) await call(users[who].token, "DELETE", `/api/items/${idOf(path)}`);
  log(`tags, stars, share ${share.url ?? ""}, ${trashed.length} in Trash`);

  // Favourites and albums.
  const real = photo.entries.filter((e) => e.device !== "scan");
  const favs = rand.shuffle(real).slice(0, 36);
  for (const [i, e] of favs.entries()) await call(i < 31 ? owner.token : sam.token, "POST", `/api/items/${itemOf.get(e)}/state`, { starred: true });
  const albumsFolder = folder("Photos/Albums");
  const mkAlbum = async (name, ids, doc = { version: 1, kind: "manual", sort: "taken" }) => {
    const made = await call(owner.token, "POST", "/api/collections/items/records", { workspace: ws, parent: albumsFolder, name, type: "album", doc });
    if (ids) for (let i = 0; i < ids.length; i += 400) await call(owner.token, "POST", `/api/albums/${made.id}/items`, { add: ids.slice(i, i + 400) });
    return made;
  };
  const idsFor = (test) => real.filter(test).map((e) => itemOf.get(e));
  const lisbonVideo = itemOf.get(MEDIA_FILES[3]);
  await mkAlbum("Lisbon 2024", [...idsFor((e) => e.event === "Lisbon and Sintra"), lisbonVideo]);
  await mkAlbum("Kids", idsFor((e) => /birthday|School/.test(e.tag)));
  await mkAlbum("Best of 2023", rand.shuffle(idsFor((e) => e.year === 2023)).slice(0, 30));
  const smart = { version: 1, kind: "smart", rules: { version: 1, show: ["photo"], scope: { kind: "workspace" }, root: { op: "all", rules: [{ field: "place", op: "near", value: { lat: 46.9658, lon: 11.0074, radiusKm: 80, label: "Sölden" } }] }, display: { view: "grid", groupBy: "none", sortBy: "taken", sortDir: "desc" }, placement: { sidebar: false, rail: false, home: false, today: false, badge: "quiet" } } };
  let smartNote = "smart album made";
  await mkAlbum("Skiing in Austria", null, smart).catch((error) => { smartNote = `smart album skipped (${String(error.message).slice(0, 120)})`; });
  log(`albums made; ${smartNote}`);

  await waitForJobs(owner, ws);
  await report(owner, ws);
}

async function waitForJobs(owner, ws) {
  const deadline = Date.now() + 15 * 60_000;
  for (;;) {
    let total = 0;
    let pending = 0;
    let places = 0;
    let cursor = "";
    do {
      const page = await call(owner.token, "GET", `/api/media?workspace=${ws}&limit=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      for (const t of page.items ?? []) {
        total += 1;
        if (!t.thumbHash && !String(t.mime).startsWith("video/")) pending += 1; // the browser makes a video poster
        if (t.meta?.place) places += 1;
      }
      cursor = page.nextCursor ?? "";
    } while (cursor);
    log(`jobs: ${total} media, ${pending} without thumbnail, ${places} with a place`);
    if (total > 0 && pending === 0) break;
    if (Date.now() > deadline) throw new Error("jobs did not finish in 15 minutes");
    await new Promise((r) => setTimeout(r, 3000));
  }
  // Duplicates, memories and the geo labels run after thumbnails; give them a moment, then ask once.
  await new Promise((r) => setTimeout(r, 8000));
  // Memories are built after a batch settles (5 minutes) and nightly; ask for them now so the first look has them.
  await call(owner.token, "POST", `/api/memories/refresh?workspace=${ws}`).catch(() => undefined);
}

async function report(owner, ws) {
  const dup = await call(owner.token, "GET", `/api/duplicates/summary?workspace=${ws}`);
  const mem = await call(owner.token, "GET", `/api/memories?workspace=${ws}&all=1`).catch(() => ({}));
  const geo = await call(owner.token, "GET", `/api/media?workspace=${ws}&limit=500&places=1`);
  const activity = await call(owner.token, "GET", `/api/workspaces/${ws}/activity?limit=100`).catch(() => ({}));
  const storage = await call(owner.token, "GET", `/api/workspaces/${ws}/storage`).catch(() => ({}));
  console.log(JSON.stringify({ duplicates: { identical: dup.identical?.groups, same: dup.same?.groups, similar: dup.similar?.groups }, memories: (mem.memories ?? []).length, mediaWithPlace: geo.items?.length, activityEntries: (activity.items ?? []).length, storageBytes: storage.used }));
  console.log(`\nSeeded in ${((Date.now() - started) / 1000).toFixed(0)} s. Sign in at ${base} as owner@example.test / ${PASSWORD} (Sam: sam@example.test / ${PASSWORD}).`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
