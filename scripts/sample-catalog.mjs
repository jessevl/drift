/**
 * @file sample-catalog.mjs
 * @description What the sample data uploads: the photo plan (events over five years, devices, EXIF values, duplicates,
 * bursts, videos) and the drive plan (client projects, household papers, music, archive, the upload-test folder). Pure
 * data from a seeded generator, so every run builds the same library; the seed script downloads, stamps and uploads it.
 * Used by: scripts/sample-drive-photos.mjs.
 */
import { localTime, rng } from "./sample-lib.mjs";

const DEVICES = {
  iphone15: { make: "Apple", model: "iPhone 15 Pro", lens: "iPhone 15 Pro back camera 6.765mm f/1.78", focal: [6.8, 6.8], f: [1.78, 1.78], folder: "Phone backup/iPhone 15 Pro", name: (n) => `IMG_${n}.JPG` },
  iphone12: { make: "Apple", model: "iPhone 12", lens: "iPhone 12 back camera 4.2mm f/1.6", focal: [4.2, 4.2], f: [1.6, 1.6], folder: "Phone backup/iPhone 12", name: (n) => `IMG_${n}.JPG` },
  pixel8: { make: "Google", model: "Pixel 8", lens: "Pixel 8 back camera 6.9mm f/1.68", focal: [6.9, 6.9], f: [1.68, 1.68], folder: "Phone backup/Pixel 8", name: (_n, t) => `PXL_${t.replace(/[: ]/g, "").slice(0, 8)}_${t.replace(/[: ]/g, "").slice(8)}123.jpg` },
  sony: { make: "SONY", model: "ILCE-7M3", lens: "FE 24-70mm F2.8 GM", focal: [24, 70], f: [2.8, 5.6], folder: "Camera", name: (n) => `DSC0${n}.JPG` },
};

const UTRECHT = [52.0907, 5.1214];
/** Events of the library; `base` is the zone's UTC offset in winter (1 Central, 0 Western Europe). */
const EVENTS = [
  { name: "Paris weekend", base: 1, at: [48.8566, 2.3522], spread: 0.03, days: [[2022, 5, 14], [2022, 5, 15]], count: 30, sony: 0.4, alt: 40, panos: 2 },
  { name: "Algarve summer", base: 0, at: [37.08, -8.45], spread: 0.35, days: [...Array.from({ length: 10 }, (_, i) => [2023, 7, 22 + i]), ...Array.from({ length: 5 }, (_, i) => [2023, 8, 1 + i])], count: 70, sony: 0.35, alt: 20, panos: 3 },
  { name: "Alps ski week", base: 1, at: [46.9658, 11.0074], spread: 0.06, days: [17, 18, 19, 20, 21, 22, 23].map((d) => [2024, 2, d]), count: 45, sony: 0.15, alt: 2100, panos: 3 },
  { name: "Lisbon and Sintra", base: 0, at: [38.7223, -9.1393], spread: 0.025, days: [9, 10, 11, 12, 13].map((d) => [2024, 10, d]), count: 55, sony: 0.3, alt: 60, panos: 2, sintraDays: [10, 11] },
];

const pad = (n, w = 2) => String(n).padStart(w, "0");

function aspect(rand, forcePano) {
  if (forcePano) return [3, 1];
  const roll = rand.next();
  if (roll < 0.4) return [3, 2];
  if (roll < 0.55) return [4, 3];
  if (roll < 0.6) return [16, 9];
  if (roll < 0.75) return [2, 3];
  if (roll < 0.87) return [3, 4];
  return [1, 1];
}

function dims(rand, forcePano) {
  const [aw, ah] = aspect(rand, forcePano);
  const roll = rand.next();
  const long = roll < 0.08 ? 4000 : roll < 0.25 ? 3000 : rand.int(8, 12) * 200;
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  return aw >= ah ? [even(long), even((long * ah) / aw)] : [even((long * aw) / ah), even(long)];
}

/** The photo plan: one entry per JPEG to download and stamp, plus videos and the copies that make duplicates. */
export function photoPlan() {
  const rand = rng(20261210);
  const entries = [];
  const counters = { iphone15: 1000, iphone12: 2000, pixel8: 0, sony: 4000 };
  const add = (event, y, mo, d, hour, deviceKey, spot, extra = {}) => {
    const dev = DEVICES[deviceKey];
    const when = localTime(event.base ?? 1, y, mo, d, hour, rand.int(0, 59), rand.int(0, 59));
    counters[deviceKey] += rand.int(1, 9);
    const [w, h] = extra.dims ?? dims(rand, extra.pano);
    const hasGps = spot !== null;
    const shot = {
      make: dev.make, model: dev.model, lens: dev.lens, text: when.text, offset: when.offset,
      exposure: [1, rand.pick([60, 125, 250, 500, 1000, 2000])], fnumber: dev.f[0] + rand.next() * (dev.f[1] - dev.f[0]),
      iso: rand.pick([50, 64, 100, 125, 200, 400, 800, 1600]), focal: dev.focal[0] + rand.next() * (dev.focal[1] - dev.focal[0]),
      ...(hasGps ? { lat: spot[0], lon: spot[1], alt: extra.alt ?? 10 } : {}),
    };
    const entry = { event: event.name, year: y, utcMs: when.utcMs, w, h, shot, device: deviceKey, by: deviceKey === "pixel8" ? "sam" : "owner", gps: hasGps, kind: "photo", tag: extra.tag ?? event.name };
    entry.folder = `Photos/${dev.folder}/${y}`;
    entry.name = dev.name(String(counters[deviceKey]).padStart(4, "0"), when.text);
    entries.push(entry);
    return entry;
  };
  const deviceFor = (y, mo, d, sony = 0) => {
    if (rand.next() < sony) return "sony";
    const date = y * 10000 + mo * 100 + d;
    if (date >= 20231001 && rand.next() < 0.3) return "pixel8";
    return date >= 20230922 ? "iphone15" : "iphone12";
  };
  const jitter = (c, s) => [c[0] + (rand.next() - 0.5) * 2 * s, c[1] + (rand.next() - 0.5) * 2 * s];

  for (const ev of EVENTS) {
    for (let i = 0; i < ev.count; i += 1) {
      const [y, mo, d] = ev.days[i % ev.days.length];
      const sintra = ev.sintraDays?.includes(d) ? [38.7978, -9.3817] : ev.at;
      const dev = deviceFor(y, mo, d, ev.sony);
      add(ev, y, mo, d, rand.int(9, 19), dev, jitter(sintra, ev.spread), { pano: i < ev.panos * 4 && i % 4 === 0, alt: ev.alt });
    }
  }
  const home = { name: "Home", base: 1 };
  const homePlace = () => jitter(UTRECHT, 0.02);
  const until = Date.UTC(2026, 11, 9);
  let made = 0;
  while (made < 150) {
    const day = new Date(Date.UTC(2021, 11, 1) + rand.next() * (until - Date.UTC(2021, 11, 1)));
    const weekend = day.getUTCDay() === 6 || day.getUTCDay() === 0;
    if (!weekend && rand.next() < 0.7) continue;
    const [y, mo, d] = [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()];
    add(home, y, mo, d, rand.int(8, 20), deviceFor(y, mo, d, 0.08), made % 19 === 0 ? null : homePlace(), { tag: "Weekend" });
    made += 1;
  }
  for (const [y, mo, d, tag] of [[2022, 3, 3, "Nina birthday"], [2023, 3, 3, "Nina birthday"], [2024, 3, 3, "Nina birthday"], [2025, 3, 3, "Nina birthday"], [2022, 9, 14, "Finn birthday"], [2023, 9, 14, "Finn birthday"], [2024, 9, 14, "Finn birthday"], [2025, 9, 14, "Finn birthday"]]) {
    for (let i = 0; i < 4; i += 1) add(home, y, mo, d, 11 + i, deviceFor(y, mo, d), homePlace(), { tag });
  }
  for (const y of [2022, 2023, 2024, 2025, 2026]) {
    for (let i = 0; i < 3; i += 1) add(home, y, 9, 1 + (y % 3), 8 + i, deviceFor(y, 9, 1), jitter([52.0921, 5.1042], 0.003), { tag: "School" });
  }
  for (const y of [2021, 2022, 2023, 2024, 2025]) {
    for (let i = 0; i < 12; i += 1) {
      add({ name: "Christmas", base: 1 }, y, 12, 24 + (i % 3), 10 + (i % 11), deviceFor(y, 12, 24, 0.2), i % 2 ? jitter([52.5168, 6.083], 0.01) : homePlace(), { tag: "Christmas" });
    }
  }
  for (const y of [2022, 2023, 2024, 2025]) {
    for (let i = 0; i < 2; i += 1) add(home, y, 12, 10, 9 + i * 5, deviceFor(y, 12, 10), homePlace(), { tag: "Weekend" });
  }
  for (let i = 0; i < 12; i += 1) {
    const e = { name: "Scan", year: 2024, utcMs: Date.UTC(2024, 5, 8, 14, i), w: 1800, h: 1200 + (i % 3) * 200, device: "scan", by: "owner", gps: false, kind: "photo", tag: "Scan", folder: "Photos/Scans", name: `Scan ${pad(i + 1, 3)}.jpg` };
    const when = localTime(1, 2024, 6, 8, 14, i, 5);
    e.shot = { make: "EPSON", model: "Perfection V600", lens: "Flatbed", text: when.text, offset: when.offset, exposure: [1, 30], fnumber: 8, iso: 100, focal: 1 };
    entries.push(e);
  }

  const photos = entries.filter((e) => e.device !== "scan");
  const copies = [];
  const used = new Set();
  const choose = (list, n) => {
    const out = [];
    for (const item of rand.shuffle(list)) {
      if (out.length === n) break;
      if (!used.has(item)) {
        used.add(item);
        out.push(item);
      }
    }
    return out;
  };
  const homePhotos = photos.filter((e) => e.event === "Home" && e.gps);
  for (const src of choose(homePhotos, 6)) copies.push({ ...src, kind: "identical", of: src, folder: "Photos/Old laptop backup" });
  for (const src of choose(photos.filter((e) => e.event !== "Home" && e.w >= 2000 && e.w / e.h < 2.5), 6)) {
    const when = new Date(src.utcMs);
    copies.push({ ...src, kind: "same", of: src, w: Math.round(src.w / 2 / 2) * 2, h: Math.round(src.h / 2 / 2) * 2, folder: "Photos/Shared with family", name: `WhatsApp Image ${when.getUTCFullYear()}-${pad(when.getUTCMonth() + 1)}-${pad(when.getUTCDate())} at ${pad(when.getUTCHours())}.${pad(when.getUTCMinutes())}.jpeg`, by: "sam" });
  }
  for (const src of choose(photos.filter((e) => e.device.startsWith("iphone") && e.w / e.h <= 1.6 && e.w / e.h >= 1), 5)) {
    for (const [i, gap] of [6, 12].entries()) {
      const shotTime = src.utcMs + gap * 1000;
      const text = src.shot.text.replace(/:(\d\d)$/, (_m, s) => `:${pad((Number(s) + gap) % 60)}`);
      const minuteCarry = Number(src.shot.text.slice(-2)) + gap >= 60;
      if (minuteCarry) continue;
      const num = Number(src.name.replace(/\D/g, "").slice(0, 4) || 0) + i + 1;
      copies.push({ ...src, kind: "burst", of: src, utcMs: shotTime, h: Math.round((src.h * (0.94 - i * 0.02)) / 2) * 2, shot: { ...src.shot, text }, name: src.name.replace(/\d{4}/, String(num).padStart(4, "0")) });
    }
  }
  return { entries, copies };
}

/** Videos (copies of the two clips) and the three extra formats, with the dates and places they sit in. */
export const MEDIA_FILES = [
  { fixture: "clip.mp4", name: "Paris Seine boat ride.mp4", folder: "Photos/Phone backup/iPhone 12/2022", date: [2022, 5, 14, 15, 20] },
  { fixture: "clip-h264.mp4", name: "Algarve beach with Nina.mp4", folder: "Photos/Phone backup/iPhone 12/2023", date: [2023, 7, 27, 12, 5] },
  { fixture: "clip.mp4", name: "Ski lesson Finn.mp4", folder: "Photos/Phone backup/iPhone 15 Pro/2024", date: [2024, 2, 20, 10, 40] },
  { fixture: "clip-h264.mp4", name: "Sintra Pena Palace walk.mp4", folder: "Photos/Phone backup/iPhone 15 Pro/2024", date: [2024, 10, 10, 14, 15] },
  { fixture: "clip.mp4", name: "Christmas morning.mp4", folder: "Photos/Phone backup/iPhone 15 Pro/2024", date: [2024, 12, 25, 9, 30] },
  { fixture: "clip-h264.mp4", name: "Nina blows out the candles.mp4", folder: "Photos/Phone backup/iPhone 15 Pro/2025", date: [2025, 3, 3, 16, 10] },
  { fixture: "photo.heic", name: "IMG_9001.HEIC", folder: "Photos/Camera/2023", date: [2023, 7, 25, 19, 40] },
  { fixture: "photo.avif", name: "Algarve sunset.avif", folder: "Photos/Camera/2023", date: [2023, 7, 30, 20, 50] },
  { fixture: "shot.nef", name: "DSC04512.NEF", folder: "Photos/Camera/2023", date: [2023, 8, 2, 11, 5] },
];

const WORDS = ["invoice", "roof terrace", "planning permission", "facade", "budget", "foundation", "deadline", "insulation", "load-bearing wall", "tender", "handover", "permit", "window frames", "kitchen", "garden"];

/** A few paragraphs of notes that mention the client, the project and some searchable words. */
export function notesText(rand, client, project, n) {
  const lines = [`# ${project} meeting ${n}`, "", `Client: ${client}`, ""];
  for (let i = 0; i < 4; i += 1) lines.push(`- ${rand.pick(WORDS)}: ${rand.pick(["agreed", "open question", "waiting for the client", "to check with the contractor", "sent for approval"])} (${rand.pick(WORDS)})`);
  lines.push("", `Next meeting in week ${rand.int(1, 52)}. Notes ${n} for ${project}.`);
  return `${lines.join("\n")}\n`;
}

const CLIENTS = {
  "Van Dijk Bakery": ["Shopfront renovation", "Roof terrace", "Kitchen extension"],
  "Studio Noord": ["Office fit-out", "Courtyard garden", "Signage"],
  "Gemeente Utrecht": ["Library annex", "Cycle shelter"],
  "Harbour Hotel": ["Lobby refurbishment", "Spa wing"],
};

const SUBS = {
  Contracts: [["Contract", "pdf"], ["Signed agreement", "pdf"], ["General terms", "docx"], ["Fee proposal", "odt"], ["NDA", "pdf"]],
  Drawings: [["Floor plan", "pdf"], ["Section A-A", "pdf"], ["Elevation north", "svg"], ["Site plan", "pdf"], ["Detail window", "png"], ["3D massing", "stl"], ["CAD export", "zip"], ["Structural drawing", "dwg"]],
  Renders: [["Render view", "png"], ["Render evening", "jpg"], ["Render aerial", "webp"], ["Material study", "gif"], ["Site photo", "heic"], ["Walkthrough", "mp4"], ["Mood board", "svg"]],
  Invoices: [["Invoice 2025", "pdf"], ["Hours", "xlsx"], ["Expenses", "csv"], ["Invoice 2026", "pdf"], ["Payment reminder", "docx"]],
  "Meeting notes": [["Kickoff notes", "md"], ["Site visit", "txt"], ["Client call", "md"], ["Kickoff deck", "pptx"], ["Presentation", "odp"], ["Decisions", "docx"], ["Action list", "json"]],
};

const FIXTURES = {
  pdf: ["small.pdf", "long.pdf"], docx: ["letter.docx", "thumb.docx"], odt: ["letter.odt"], xlsx: ["book.xlsx", "thumb.xlsx"], ods: ["sheet.ods"],
  pptx: ["deck.pptx", "plain.pptx"], odp: ["talk.odp"], svg: ["vector.svg", "alpha.svg"], png: ["image.png"], jpg: ["photo.jpg"], webp: ["photo.webp"],
  gif: ["image.gif"], heic: ["photo.heic"], stl: ["cube.stl"], zip: ["bundle.zip"], dwg: ["opaque.bin"], mp4: ["clip.mp4", "clip-h264.mp4"],
  mp3: ["song.mp3"], flac: ["song.flac"], epub: ["story.epub"], cbz: ["comic.cbz"], rs: ["code.rs"],
};
const TEXT_EXT = new Set(["md", "txt", "csv", "json"]);

/** All drive files as { dir, name, fixture | text, by }, in folder order. `text` is generated per file. */
export function drivePlan() {
  const rand = rng(777);
  const files = [];
  const put = (dir, name, ext, text, by = "owner") => {
    const full = `${name}.${ext}`;
    if (TEXT_EXT.has(ext)) files.push({ dir, name: full, text: text ?? `${name}\n${rand.pick(WORDS)} ${rand.pick(WORDS)}\n`, by });
    else files.push({ dir, name: full, fixture: rand.pick(FIXTURES[ext]), by });
  };
  const fill = (dir, list, count, client, project, by) => {
    for (let i = 0; i < count; i += 1) {
      const [base, ext] = list[i % list.length];
      const round = Math.floor(i / list.length);
      const name = round === 0 ? base : `${base} ${round + 1}`;
      const n = i + 1;
      let text;
      if (ext === "csv") text = `item,hours,amount\n${rand.pick(WORDS)},${rand.int(1, 40)},${rand.int(100, 9000)}\n${rand.pick(WORDS)},${rand.int(1, 40)},${rand.int(100, 9000)}\ninvoice total,,${rand.int(1000, 20000)}\n`;
      else if (ext === "json") text = JSON.stringify({ project, client, actions: [{ what: rand.pick(WORDS), who: rand.pick(["Ines", "Sam", "contractor"]) }] }, null, 2) + "\n";
      else if (TEXT_EXT.has(ext)) text = notesText(rand, client, project, n);
      put(dir, name, ext, text, by);
    }
  };
  for (const [client, projects] of Object.entries(CLIENTS)) {
    for (const project of projects) {
      for (const [sub, list] of Object.entries(SUBS)) {
        fill(`Clients/${client}/${project}/${sub}`, list, 10, client, project);
      }
      fill(`Clients/${client}/${project}/Drawings/Revision A`, SUBS.Drawings, 5, client, project);
      fill(`Clients/${client}/${project}/Renders/Final`, SUBS.Renders, 5, client, project);
    }
  }
  const household = {
    "Household/Insurance": [["Car insurance policy 2026", "pdf"], ["Home insurance policy", "pdf"], ["Health insurance statement 2025", "pdf"], ["Travel insurance Portugal", "pdf"], ["Liability insurance", "docx"]],
    "Household/Taxes 2025": [["Tax return 2025", "pdf"], ["Annual statement employer", "pdf"], ["Mortgage interest 2025", "xlsx"], ["Deductions", "csv"], ["Receipts summary", "ods"]],
    "Household/School": [["Report card Nina 2025", "pdf"], ["Excursion form Finn", "docx"], ["School calendar 2026", "pdf"], ["Parent evening", "md"], ["Swim diploma", "jpg"], ["Lunch menu", "pdf"]],
    "Household/IDs": [["Passport Ines", "jpg"], ["ID card scan", "pdf"], ["Driver licence Sam", "jpg"], ["Passport Sam", "pdf"], ["Birth certificate Nina", "pdf"]],
    "Household/Letters": [["Letter from municipality", "pdf"], ["Waste collection notice", "pdf"], ["Energy contract", "pdf"], ["Bank statement", "pdf"], ["Neighbours note", "txt"]],
    "Household/Receipts": [["Receipt dishwasher", "pdf"], ["Receipt glasses", "jpg"], ["Receipt supermarket", "png"], ["Receipt bike repair", "pdf"], ["Receipt school books", "pdf"]],
  };
  for (const [dir, list] of Object.entries(household)) {
    fill(dir, list, dir.endsWith("Receipts") ? 30 : dir.endsWith("Insurance") || dir.endsWith("IDs") ? 8 : 12, "Household", dir.split("/")[1], dir.endsWith("School") ? "sam" : "owner");
  }
  const album = ["Blue Hour", "Slow Mornings", "City Lights", "Rain on Glass", "Late Train"];
  for (const dir of ["Music/Jazz", "Music/Kids songs", "Music/Road trip"]) {
    for (let i = 0; i < 8; i += 1) put(dir, `${String(i + 1).padStart(2, "0")} ${album[i % 5]} ${Math.floor(i / 5) + 1}`, i % 4 === 3 ? "flac" : "mp3");
  }
  const archive = [["Old projects 2019", "zip"], ["Comic sample", "cbz"], ["Story ebook", "epub"], ["Scan notes", "txt"], ["Budget 2019", "xlsx"], ["Old letter", "docx"], ["Prototype", "stl"], ["Sketch", "svg"]];
  fill("Archive/2019", archive, 20, "Archive", "2019", "owner");
  fill("Archive/2020", archive, 20, "Archive", "2020", "owner");
  for (let i = 1; i <= 200; i += 1) {
    const n = String(i).padStart(3, "0");
    files.push({ dir: "Upload test", name: `file-${n}.${i % 5 === 0 ? "csv" : "txt"}`, text: `Upload test file ${n}\n${"line of text\n".repeat(i % 7 + 1)}`, by: "owner" });
  }
  return files;
}
