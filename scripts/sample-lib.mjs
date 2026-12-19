/**
 * @file sample-lib.mjs
 * @description Pure helpers of the sample data (sample-drive-photos.mjs): a seeded random generator, the EXIF
 * writer that puts a date, camera, exposure and GPS position into a JPEG, the EU summer-time rule, and the patch that
 * stamps a creation date into an MP4's movie header. No dependencies, so the seed needs no npm install.
 * Used by: scripts/sample-drive-photos.mjs and its test.
 */

/** mulberry32: a small seeded generator, so every run seeds the same library. */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (list) => list[Math.floor(next() * list.length)],
    shuffle: (list) => {
      const out = [...list];
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
  };
}

const pad = (n, width = 2) => String(n).padStart(width, "0");

/** The last Sunday of a month (UTC date) at 01:00 UTC, where EU summer time starts and ends. */
function lastSundayUtc(year, month) {
  const last = new Date(Date.UTC(year, month + 1, 0, 1));
  last.setUTCDate(last.getUTCDate() - last.getUTCDay());
  return last.getTime();
}

/** UTC offset in hours of a European zone (`base` = 1 for Central, 0 for Western) at a UTC time. */
export function euOffsetHours(base, utcMs) {
  const year = new Date(utcMs).getUTCFullYear();
  const summer = utcMs >= lastSundayUtc(year, 2) && utcMs < lastSundayUtc(year, 9);
  return base + (summer ? 1 : 0);
}

/** A local wall-clock time in a zone as the UTC instant and the "+01:00" offset text. */
export function localTime(base, y, mo, d, h, mi, s) {
  const naive = Date.UTC(y, mo - 1, d, h, mi, s);
  const offset = euOffsetHours(base, naive - base * 3_600_000);
  const sign = offset < 0 ? "-" : "+";
  return {
    utcMs: naive - offset * 3_600_000,
    text: `${y}:${pad(mo)}:${pad(d)} ${pad(h)}:${pad(mi)}:${pad(s)}`,
    offset: `${sign}${pad(Math.abs(offset))}:00`,
  };
}

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };

const ascii = (text) => ({ type: 2, count: text.length + 1, bytes: Buffer.from(`${text}\0`, "latin1") });
const short = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return { type: 3, count: 1, bytes: b };
};
const rationals = (pairs) => {
  const b = Buffer.alloc(pairs.length * 8);
  pairs.forEach(([n, d], i) => {
    b.writeUInt32LE(n, i * 8);
    b.writeUInt32LE(d, i * 8 + 4);
  });
  return { type: 5, count: pairs.length, bytes: b };
};
const bytes = (list, type = 1) => ({ type, count: list.length, bytes: Buffer.from(list) });

/** Degrees as the three rationals of an EXIF GPS coordinate. */
function dms(value) {
  const abs = Math.abs(value);
  const deg = Math.floor(abs);
  const min = Math.floor((abs - deg) * 60);
  const sec = Math.round(((abs - deg) * 60 - min) * 60 * 10000);
  return rationals([[deg, 1], [min, 1], [sec, 10000]]);
}

/** Lays out IFDs (each a Map of tag -> value, linked by LONG pointers resolved at write time) after an 8-byte TIFF header. */
function layoutTiff(ifds) {
  const sizes = ifds.map((ifd) => 2 + ifd.size * 12 + 4);
  const starts = [];
  let cursor = 8;
  for (const size of sizes) {
    starts.push(cursor);
    cursor += size;
  }
  const data = [];
  let dataAt = cursor;
  const out = Buffer.alloc(cursor);
  out.write("II", 0, "latin1");
  out.writeUInt16LE(42, 2);
  out.writeUInt32LE(8, 4);
  ifds.forEach((ifd, index) => {
    let at = starts[index];
    out.writeUInt16LE(ifd.size, at);
    at += 2;
    for (const [tag, raw] of [...ifd].sort((a, b) => a[0] - b[0])) {
      const value = typeof raw === "function" ? { type: 4, count: 1, bytes: (() => { const b = Buffer.alloc(4); b.writeUInt32LE(starts[raw()]); return b; })() } : raw;
      out.writeUInt16LE(tag, at);
      out.writeUInt16LE(value.type, at + 2);
      out.writeUInt32LE(value.count, at + 4);
      if (value.bytes.length <= 4) {
        value.bytes.copy(out, at + 8);
      } else {
        out.writeUInt32LE(dataAt, at + 8);
        data.push(value.bytes);
        dataAt += value.bytes.length + (value.bytes.length % 2);
        if (value.bytes.length % 2) data.push(Buffer.alloc(1));
      }
      at += 12;
    }
  });
  return Buffer.concat([out, ...data]);
}

/**
 * The EXIF APP1 segment (marker included) for a photo. `shot` = { make, model, lens, text, offset, exposure: [n, d],
 * fnumber, iso, focal, lat?, lon?, alt?, subsec? }; Orientation is always 1 (upright), as the picture is.
 */
export function exifSegment(shot) {
  const ifd0 = new Map([
    [0x010f, ascii(shot.make)],
    [0x0110, ascii(shot.model)],
    [0x0112, short(1)],
    [0x0132, ascii(shot.text)],
    [0x8769, () => 1],
  ]);
  const exif = new Map([
    [0x829a, rationals([shot.exposure])],
    [0x829d, rationals([[Math.round(shot.fnumber * 10), 10]])],
    [0x8827, short(shot.iso)],
    [0x9000, { type: 7, count: 4, bytes: Buffer.from("0231", "latin1") }],
    [0x9003, ascii(shot.text)],
    [0x9004, ascii(shot.text)],
    [0x9010, ascii(shot.offset)],
    [0x9011, ascii(shot.offset)],
    [0x920a, rationals([[Math.round(shot.focal * 100), 100]])],
    [0x9291, ascii(shot.subsec ?? "00")],
    [0xa434, ascii(shot.lens)],
  ]);
  const ifds = [ifd0, exif];
  if (shot.lat !== undefined && shot.lon !== undefined) {
    ifd0.set(0x8825, () => 2);
    const gps = new Map([
      [0x0000, bytes([2, 3, 0, 0])],
      [0x0001, ascii(shot.lat < 0 ? "S" : "N")],
      [0x0002, dms(shot.lat)],
      [0x0003, ascii(shot.lon < 0 ? "W" : "E")],
      [0x0004, dms(shot.lon)],
    ]);
    if (shot.alt !== undefined) {
      gps.set(0x0005, bytes([shot.alt < 0 ? 1 : 0]));
      gps.set(0x0006, rationals([[Math.round(Math.abs(shot.alt) * 10), 10]]));
    }
    ifds.push(gps);
  }
  const tiff = layoutTiff(ifds);
  const head = Buffer.alloc(10);
  head.writeUInt16BE(0xffe1, 0);
  head.writeUInt16BE(2 + 6 + tiff.length, 2);
  head.write("Exif\0\0", 4, "latin1");
  return Buffer.concat([head, tiff]);
}

/** A JPEG with its existing Exif segment (picsum writes a bare one) replaced by `segment`, placed after the JFIF header if there is one. */
export function withExif(jpeg, segment) {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error("not a JPEG");
  const kept = [];
  let at = 2;
  while (at + 4 <= jpeg.length && jpeg[at] === 0xff && jpeg[at + 1] >= 0xe0 && jpeg[at + 1] <= 0xef) {
    const end = at + 2 + jpeg.readUInt16BE(at + 2);
    const isExif = jpeg[at + 1] === 0xe1 && jpeg.toString("latin1", at + 4, at + 8) === "Exif";
    if (!isExif) kept.push(jpeg.subarray(at, end));
    at = end;
  }
  const jfif = kept.filter((s) => s[1] === 0xe0);
  const rest = kept.filter((s) => s[1] !== 0xe0);
  return Buffer.concat([jpeg.subarray(0, 2), ...jfif, segment, ...rest, jpeg.subarray(at)]);
}

/**
 * Reads back what the writer wrote (tag -> value for the three IFDs), the way a reader does: the test and the seed's own
 * check use it. Returns { ifd0, exif, gps } of Maps; rationals as numbers, text without the terminator.
 */
export function readExif(jpeg) {
  let at = 2;
  while (at + 4 <= jpeg.length && jpeg[at] === 0xff) {
    const size = jpeg.readUInt16BE(at + 2);
    if (jpeg[at + 1] === 0xe1 && jpeg.toString("latin1", at + 4, at + 8) === "Exif") {
      const tiff = jpeg.subarray(at + 10, at + 2 + size);
      const readIfd = (offset) => {
        const map = new Map();
        const n = tiff.readUInt16LE(offset);
        for (let i = 0; i < n; i += 1) {
          const e = offset + 2 + i * 12;
          const tag = tiff.readUInt16LE(e);
          const type = tiff.readUInt16LE(e + 2);
          const count = tiff.readUInt32LE(e + 4);
          const length = count * (TYPE_SIZE[type] ?? 1);
          const from = length <= 4 ? e + 8 : tiff.readUInt32LE(e + 8);
          const raw = tiff.subarray(from, from + length);
          if (type === 2) map.set(tag, raw.toString("latin1").replace(/\0$/, ""));
          else if (type === 3) map.set(tag, raw.readUInt16LE(0));
          else if (type === 4) map.set(tag, raw.readUInt32LE(0));
          else if (type === 5) {
            const values = [];
            for (let k = 0; k < count; k += 1) values.push(raw.readUInt32LE(k * 8) / raw.readUInt32LE(k * 8 + 4));
            map.set(tag, count === 1 ? values[0] : values);
          } else map.set(tag, [...raw]);
        }
        return map;
      };
      const ifd0 = readIfd(tiff.readUInt32LE(4));
      return {
        ifd0,
        exif: ifd0.has(0x8769) ? readIfd(ifd0.get(0x8769)) : new Map(),
        gps: ifd0.has(0x8825) ? readIfd(ifd0.get(0x8825)) : new Map(),
      };
    }
    at += 2 + size;
  }
  return undefined;
}

/** Seconds between 1904-01-01 (the MP4 epoch) and a UTC millisecond time. */
const mp4Seconds = (utcMs) => Math.floor(utcMs / 1000) + 2_082_844_800;

/** A copy of an MP4 whose movie, track and media headers carry `utcMs` as their creation and modification time. */
export function stampMp4(mp4, utcMs) {
  const out = Buffer.from(mp4);
  const seconds = mp4Seconds(utcMs);
  for (const kind of ["mvhd", "tkhd", "mdhd"]) {
    let from = 0;
    for (;;) {
      const at = out.indexOf(kind, from, "latin1");
      if (at < 0) break;
      from = at + 4;
      const version = out[at + 4];
      if (version === 0) {
        out.writeUInt32BE(seconds, at + 8);
        out.writeUInt32BE(seconds, at + 12);
      } else if (version === 1) {
        out.writeBigUInt64BE(BigInt(seconds), at + 8);
        out.writeBigUInt64BE(BigInt(seconds), at + 16);
      }
    }
  }
  return out;
}
