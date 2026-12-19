/**
 * @file gen-types.test.mjs
 * @description Script tests for the type generator and check-generated.sh: idempotence, staleness detection, manifest validation.
 * Run with `node --test scripts/` (part of `make check`).
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gen = path.join(repo, 'scripts/gen-types.mjs');
const check = path.join(repo, 'scripts/check-generated.sh');
const generated = ['frontend/src/generated/itemTypes.ts', 'backend/internal/types/generated.go', 'frontend/src/generated/smartFields.ts', 'backend/internal/smart/fields_generated.go', 'frontend/src/generated/formulaFunctions.ts', 'backend/internal/bases/formula/manifest_generated.go'];

const tmpDirs = [];
after(() => tmpDirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A scratch repo root holding the real manifest, schema and committed generated files. */
function scratchRoot() {
  const dir = mkdtempSync(path.join(tmpdir(), 'drift-gen-'));
  tmpDirs.push(dir);
  mkdirSync(path.join(dir, 'shared'), { recursive: true });
  for (const f of ['shared/item-types.json', 'shared/item-types.schema.json', 'shared/smart-fields.json', 'shared/formula-functions.json', ...generated]) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    cpSync(path.join(repo, f), path.join(dir, f));
  }
  return dir;
}

const runCheck = (root) => spawnSync('bash', [check], { env: { ...process.env, DRIFT_ROOT: root }, encoding: 'utf8' });
const runGen = (root) => spawnSync('node', [gen, '--root', root], { encoding: 'utf8' });
const editManifest = (root, edit) => {
  const file = path.join(root, 'shared/item-types.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  edit(manifest);
  writeFileSync(file, JSON.stringify(manifest, null, 2));
};

test('the committed generated files are up to date', () => {
  const res = runCheck(repo);
  assert.equal(res.status, 0, res.stderr);
});

test('make gen is idempotent', () => {
  const root = scratchRoot();
  assert.equal(runGen(root).status, 0);
  const first = generated.map((f) => readFileSync(path.join(root, f), 'utf8'));
  assert.equal(runGen(root).status, 0);
  const second = generated.map((f) => readFileSync(path.join(root, f), 'utf8'));
  assert.deepEqual(second, first);
  assert.deepEqual(first, generated.map((f) => readFileSync(path.join(repo, f), 'utf8')), 'generated output differs from the committed files');
});

test('check-generated fails when the manifest changes without regenerating', () => {
  const root = scratchRoot();
  editManifest(root, (m) => {
    m.types.find((t) => t.type === 'page').mime = 'application/x-changed+json';
  });
  const res = runCheck(root);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /stale/);

  assert.equal(runGen(root).status, 0);
  assert.equal(runCheck(root).status, 0, 'regenerating must fix it');
});

test('check-generated fails when a generated file is edited by hand', () => {
  const root = scratchRoot();
  const file = path.join(root, generated[0]);
  writeFileSync(file, `${readFileSync(file, 'utf8')}// hand edit\n`);
  assert.notEqual(runCheck(root).status, 0);
});

test('an invalid manifest is rejected with a useful message and writes nothing', () => {
  const cases = [
    ['unknown storage', (m) => (m.types[1].storage = 'cloud'), /storage/],
    ['missing field', (m) => delete m.types[1].glyph, /glyph/],
    ['extra property', (m) => (m.types[1].surprise = true), /surprise/],
    ['duplicate extension', (m) => (m.types[2].extension = '.dpage'), /duplicate extension/],
    ['native type without a format', (m) => (m.types[1].format = null), /native types/],
    ['extension on a file type', (m) => (m.types.find((t) => t.type === 'file').extension = '.bin'), /only native types/],
    ['no folder', (m) => m.types.splice(0, 1), /folder/],
  ];
  for (const [name, edit, pattern] of cases) {
    const root = scratchRoot();
    const before = readFileSync(path.join(root, generated[0]), 'utf8');
    editManifest(root, edit);
    const res = runGen(root);
    assert.notEqual(res.status, 0, name);
    assert.match(res.stderr, pattern, name);
    assert.equal(readFileSync(path.join(root, generated[0]), 'utf8'), before, `${name}: output must not change`);
  }
});

test('gofmt accepts the generated Go', () => {
  const out = execFileSync('gofmt', ['-l', path.join(repo, generated[1])], { encoding: 'utf8' });
  assert.equal(out.trim(), '');
});
