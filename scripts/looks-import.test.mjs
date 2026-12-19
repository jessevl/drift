/**
 * @file looks-import.test.mjs
 * @description Script tests for the looks converter: a known preset (Kodak Portra 400) becomes the expected editor values, the profile follows the treatment and look, Lightroom's wheel hues and curves convert as documented, a custom white balance becomes curve gains, vignette shape and sharpening detail are recorded as ignored, a setting the editor cannot map stops the conversion, the overlay adds effects with notes, adapts only creative looks and retires looks to shared/looks/retired (naming an offered look), and running it again writes exactly the committed shared/looks files.
 * Run with `node --test scripts/` (part of `make check`).
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { adaptPreset, convertCurve, convertPreset, importLooks, naturalSpline, parseXmp, SELECTION, SOURCE, wheelHueToOklch, whiteBalanceGains, withOverlay } from './looks-import.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const presets = path.join(repo, 'third_party/emulsion-presets');
const tmp = mkdtempSync(path.join(tmpdir(), 'drift-looks-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const entry = (name) => SELECTION.find((e) => e.file.endsWith(`/${name}.xmp`));
const convert = (name) => convertPreset(parseXmp(readFileSync(path.join(presets, entry(name).file), 'utf8')), entry(name));

test('Kodak Portra 400 becomes the expected slider values', () => {
  const look = convert('Kodak Portra 400');
  assert.equal(look.id, 'kodak-portra-400');
  assert.equal(look.name, 'Kodak Portra 400');
  assert.deepEqual(look.source, { ...SOURCE, file: 'Presets/Color-Negative/Kodak Portra 400.xmp', name: 'Kodak Portra 400' });
  const s = look.settings;
  assert.equal(s.profile, 'color');
  assert.deepEqual(s.light, { exposure: 0.5, contrast: -7.5, highlights: -55, shadows: 32, whites: -2, blacks: 12 });
  assert.deepEqual(s.color, { vibrance: 0, saturation: 0 });
  assert.deepEqual(s.mixer.green, { h: -15, s: -22.5, l: 0 });
  assert.deepEqual(s.mixer.orange, { h: -3, s: -5, l: 15 });
  assert.deepEqual(s.grading.shadows, { h: wheelHueToOklch(210), c: 8, l: 0 });
  assert.deepEqual(s.grading.highlights, { h: wheelHueToOklch(45), c: 12, l: 0 });
  assert.equal(s.grading.blending, 50);
  assert.deepEqual(s.effects, {
    clarity: 0, texture: 0, dehaze: 0, vignette: 0, grain: 28, grainSize: 25, grainRoughness: 50, grainColor: 0,
    halation: 0, halationRadius: 50, halationThreshold: 60, halationColor: 30, bloom: 0, bloomRadius: 50, bloomWarmth: 0, sharpen: 10,
  });
  assert.deepEqual(s.curve.rgb, [[0, 0], [1, 1]]);
  // The original Lightroom values stay in the file.
  assert.equal(look.lightroom.Highlights2012, -55);
  assert.equal(look.lightroom.Look, 'Adobe Color');
});

test('the profile follows the treatment and the look', () => {
  assert.equal(convert('Kodak Tri-X 400').settings.profile, 'mono');
  assert.equal(convert('Kodak Tri-X 400').settings.bw.blue, -40);
  assert.equal(convert('Fuji Velvia 50').settings.profile, 'vivid');
  assert.equal(convert('Cinestill 800T').name, 'CineStill 800T');
  assert.equal(convert('Cinestill 800T').settings.effects.vignette, -7.5);
});

test('wheel hues become the OkLCh hue of the sRGB colour at that angle', () => {
  assert.ok(Math.abs(wheelHueToOklch(0) - 29.2) < 0.1);
  assert.ok(Math.abs(wheelHueToOklch(60) - 110) < 0.5);
  assert.ok(Math.abs(wheelHueToOklch(240) - 264.1) < 0.1);
  assert.equal(wheelHueToOklch(360), wheelHueToOklch(0));
});

test('curves keep Lightroom’s points and add the spline’s midpoints', () => {
  assert.deepEqual(convertCurve(undefined), [[0, 0], [1, 1]]);
  const lr = [[0, 0], [42, 28], [128, 128], [213, 230], [255, 255]];
  const pts = convertCurve(lr);
  assert.equal(pts.length, 9);
  for (const [x, y] of lr) assert.ok(pts.some(([a, b]) => Math.abs(a - x / 255) < 1e-4 && Math.abs(b - y / 255) < 1e-4));
  const spline = naturalSpline(lr.map(([x, y]) => [x / 255, y / 255]));
  for (const [x, y] of pts) assert.ok(Math.abs(spline(x) - y) < 1e-4);
  for (let i = 1; i < pts.length; i++) assert.ok(pts[i][1] >= pts[i - 1][1]);
  // The natural spline: zero curvature at the ends, so it is straight there.
  const d = (t) => (spline(t + 1e-4) - 2 * spline(t) + spline(t - 1e-4)) / 1e-8;
  assert.ok(Math.abs(d(1e-4)) < 0.05);
});

test('a setting the editor cannot map stops the conversion', () => {
  const text = readFileSync(path.join(presets, entry('Kodak Gold 200').file), 'utf8').replace('crs:Blacks2012=', 'crs:RedHue="+10" crs:Blacks2012=');
  assert.throws(() => convertPreset(parseXmp(text), entry('Kodak Gold 200')), /RedHue/);
  const smoothed = readFileSync(path.join(presets, entry('Kodak Gold 200').file), 'utf8').replace('crs:LuminanceSmoothing="0"', 'crs:LuminanceSmoothing="20"');
  assert.throws(() => convertPreset(parseXmp(smoothed), entry('Kodak Gold 200')), /LuminanceSmoothing/);
});

test('a custom white balance becomes curve gains relative to daylight, nothing clipped', () => {
  assert.deepEqual(whiteBalanceGains(5500, 0), [1, 1, 1]);
  const warm = whiteBalanceGains(6100, 0);
  assert.equal(warm[0], 1);
  assert.ok(warm[2] < warm[1] && warm[1] < 1);
  const cool = whiteBalanceGains(4900, 0);
  assert.equal(cool[2], 1);
  assert.ok(cool[0] < cool[1]);
  const magenta = whiteBalanceGains(5500, 20);
  assert.ok(magenta[1] < magenta[0] && magenta[1] < magenta[2]);
  const riviera = convert('Italian Riviera');
  assert.deepEqual(riviera.settings.curve.b.at(-1), [1, Math.round(0.9216 * whiteBalanceGains(6100, 0)[2] * 1e4) / 1e4]);
  assert.equal(riviera.lightroom.Temperature, 6100);
});

test('vignette shape and sharpening detail are recorded as ignored, not converted', () => {
  assert.deepEqual(convert('Matte Fade').ignored, ['PostCropVignetteFeather', 'PostCropVignetteMidpoint']);
  assert.equal(convert('Matte Fade').settings.effects.vignette, -8);
  assert.equal(convert('Kodak Portra 400').ignored, undefined);
});

test('the overlay adds film character with notes, and adapts only creative looks', () => {
  const portra = convert('Kodak Portra 400');
  const look = withOverlay(portra, { 'kodak-portra-400': { notes: 'Why.', effects: { halation: 6, bloomWarmth: -20 } } });
  assert.equal(look.notes, 'Why.');
  assert.equal(look.settings.effects.halation, 6);
  assert.equal(look.settings.effects.bloomWarmth, -20);
  assert.equal(look.settings.effects.grain, 28);
  assert.equal(withOverlay(portra, { 'kodak-portra-400': { notes: 'x', effects: { grain: 40, grainSize: 35 } } }).settings.effects.grain, 40);
  assert.throws(() => withOverlay(portra, {}), /needs notes/);
  assert.throws(() => withOverlay(portra, { 'kodak-portra-400': { notes: 'x', effects: { contrast: 5 } } }), /preset's to set/);
  assert.throws(() => withOverlay(portra, { 'kodak-portra-400': { notes: 'x', effects: { halation: 140 } } }), /from 0 to 100/);
  const parsed = parseXmp(readFileSync(path.join(presets, entry('Kodak Portra 400').file), 'utf8'));
  assert.throws(() => adaptPreset(parsed, entry('Kodak Portra 400'), { 'kodak-portra-400': { notes: 'x', adapt: { Contrast2012: 0 } } }), /film look/);
  const riv = parseXmp(readFileSync(path.join(presets, entry('Italian Riviera').file), 'utf8'));
  const { parsed: adapted, adapted: record } = adaptPreset(riv, entry('Italian Riviera'), { riviera: { notes: 'x', adapt: { Temperature: 5500, ToneCurvePV2012Blue: null } } });
  assert.deepEqual(record.Temperature, [6100, 5500]);
  const out = convertPreset(adapted, entry('Italian Riviera'));
  assert.deepEqual(out.settings.curve.b, [[0, 0], [1, 1]]);
  assert.notDeepEqual(out.settings.curve.r, [[0, 0], [1, 1]]);
  assert.throws(() => adaptPreset(riv, entry('Italian Riviera'), { riviera: { notes: 'x', adapt: { RedHue: 5 } } }), /does not map/);
});

test('the overlay retires a look only in favour of an offered one', () => {
  const portra = convert('Kodak Portra 400');
  assert.equal(withOverlay(portra, { 'kodak-portra-400': { notes: 'x', retired: 'kodak-portra-160' } }).retired, 'kodak-portra-160');
  assert.equal(withOverlay(portra, { 'kodak-portra-400': { notes: 'x' } }).retired, undefined);
  assert.throws(() => withOverlay(portra, { 'kodak-portra-400': { notes: 'x', retired: 'kodak-portra-400' } }), /look that replaces it/);
  assert.throws(() => withOverlay(portra, { 'kodak-portra-400': { notes: 'x', retired: 5 } }), /look that replaces it/);
});

test('running it again writes exactly the committed look files, the retired ones apart', () => {
  const looks = importLooks(presets, tmp);
  assert.equal(looks.length, 36);
  assert.equal(looks.filter((l) => l.group === 'creative').length, 10);
  assert.equal(looks.filter((l) => l.retired).length, 9);
  for (const l of looks) assert.ok(l.notes.length > 20, l.id);
  for (const l of looks.filter((x) => x.retired)) assert.ok(looks.some((o) => o.id === l.retired && !o.retired), l.id);
  for (const dir of ['', 'retired']) {
    const json = (root) => readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.json')).sort();
    const committed = json(path.join(repo, 'shared/looks'));
    assert.deepEqual(json(tmp), committed);
    for (const f of committed) assert.equal(readFileSync(path.join(tmp, dir, f), 'utf8'), readFileSync(path.join(repo, 'shared/looks', dir, f), 'utf8'), `${f} is stale: run make looks-import`);
  }
  assert.equal(readdirSync(path.join(tmp, 'retired')).length, 9);
});
