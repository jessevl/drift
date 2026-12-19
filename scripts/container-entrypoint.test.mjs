// @file container-entrypoint.test.mjs
// @description Tests that the entrypoint chowns only what the app user does not own yet.
// Used by: make check-scripts (node --test).
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const script = new URL('./container-entrypoint.sh', import.meta.url).pathname

// Runs the entrypoint as a fake root with stub `id`, `su-exec` and `chown`; returns the paths chown was asked to change.
function run(uid) {
  const root = mkdtempSync(join(tmpdir(), 'entrypoint-'))
  const bin = join(root, 'bin')
  const data = join(root, 'pb_data')
  mkdirSync(bin)
  mkdirSync(join(data, 'storage', 'blobs'), { recursive: true })
  writeFileSync(join(data, 'storage', 'blobs', 'a'), 'x')
  const log = join(root, 'chown.log')
  const stub = (name, body) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  stub('id', 'echo 0')
  stub('su-exec', 'exit 0')
  stub('chown', `shift 2; for p in "$@"; do echo "$p" >> "${log}"; done`)
  execFileSync('/bin/sh', [script, 'serve'], {
    env: { PATH: `${bin}:${process.env.PATH}`, DRIFT_DATA_DIR: data, DRIFT_RUN_UID: String(uid), DRIFT_RUN_GID: String(process.getgid()) },
  })
  try {
    return readFileSync(log, 'utf8').split('\n').filter(Boolean)
  } catch {
    return []
  }
}

test('chowns nothing when the app user already owns the tree', () => {
  assert.deepEqual(run(process.getuid()), [])
})

test('chowns every entry owned by someone else', () => {
  const changed = run(process.getuid() + 1)
  assert.ok(changed.some((p) => p.endsWith('/blobs/a')))
  assert.ok(changed.some((p) => p.endsWith('/pb_data')))
})
