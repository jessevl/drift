/**
 * @file sample-drive-photos.test.mjs
 * @description Tests the sample data's pure parts: the EXIF writer round-trips, the summer-time rule, the MP4 date stamp and the plans' sizes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { euOffsetHours, exifSegment, localTime, readExif, stampMp4, withExif } from "./sample-lib.mjs";
import { drivePlan, photoPlan } from "./sample-catalog.mjs";

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, 0xff, 0xd9]);

test("the EXIF segment carries date, camera, exposure and position", () => {
  const when = localTime(1, 2024, 2, 20, 10, 30, 5);
  const out = withExif(jpeg, exifSegment({ make: "Apple", model: "iPhone 15 Pro", lens: "lens", text: when.text, offset: when.offset, exposure: [1, 250], fnumber: 1.78, iso: 100, focal: 6.8, lat: 46.9658, lon: -11.0074, alt: 2000 }));
  const read = readExif(out);
  assert.equal(read.ifd0.get(0x0110), "iPhone 15 Pro");
  assert.equal(read.exif.get(0x9003), "2024:02:20 10:30:05");
  assert.equal(read.exif.get(0x9011), "+01:00");
  assert.ok(Math.abs(read.gps.get(0x0002)[0] - 46) < 1e-9);
  assert.equal(read.gps.get(0x0003), "W");
  assert.equal(out.subarray(-2).toString("hex"), "ffd9");
});

test("EU summer time and local time", () => {
  assert.equal(euOffsetHours(1, Date.UTC(2024, 6, 1)), 2);
  assert.equal(euOffsetHours(0, Date.UTC(2024, 0, 1)), 0);
  assert.equal(localTime(0, 2023, 7, 22, 12, 0, 0).utcMs, Date.UTC(2023, 6, 22, 11));
});

test("an MP4 gets its creation date", () => {
  const mvhd = Buffer.concat([Buffer.from("mvhd"), Buffer.alloc(24)]);
  const out = stampMp4(mvhd, Date.UTC(2024, 0, 1));
  assert.equal(out.readUInt32BE(8), Math.floor(Date.UTC(2024, 0, 1) / 1000) + 2_082_844_800);
});

test("the plans are as large as expected", () => {
  const photos = photoPlan();
  assert.ok(photos.entries.length >= 450 && photos.entries.length <= 520);
  assert.ok(photos.entries.some((e) => !e.gps));
  assert.equal(photos.copies.filter((c) => c.kind === "identical").length, 6);
  assert.equal(photos.copies.filter((c) => c.kind === "same").length, 6);
  const names = new Set(drivePlan().map((f) => `${f.dir}/${f.name}`));
  assert.ok(names.size >= 900);
  assert.ok(names.has("Household/Insurance/Car insurance policy 2026.pdf"));
});
