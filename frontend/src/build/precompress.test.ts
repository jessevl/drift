/**
 * @file precompress.test.ts
 * @description Tests the build's precompression: which files get copies, that the copies decode to the original, that a copy which saves too little is skipped, and that the cache is reused and pruned.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isCompressible, precompressDir } from './precompress';

let root = '';
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(process.env.TMPDIR ?? os.tmpdir(), 'precompress-'));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('isCompressible', () => {
  it('takes scripts, styles, WebAssembly, JSON and SVG of 1 KB and more', () => {
    for (const name of ['a.js', 'a.css', 'a.wasm', 'a.json', 'a.svg']) expect(isCompressible(name, 2048)).toBe(true);
    expect(isCompressible('a.js', 100)).toBe(false);
    for (const name of ['a.woff2', 'a.png', 'a.ttf.zst', 'a.js.br']) expect(isCompressible(name, 2048)).toBe(false);
  });
});

describe('precompressDir', () => {
  it('writes .br and .gz copies that decode to the original, skips incompressible files, and reuses the cache', async () => {
    const dist = path.join(root, 'dist');
    const cache = path.join(root, 'cache');
    await fs.mkdir(path.join(dist, 'assets'), { recursive: true });
    const script = Buffer.from('export const value = "drift";\n'.repeat(400));
    await fs.writeFile(path.join(dist, 'assets', 'main-abc.js'), script);
    // Random bytes do not compress: no copy is worth sending.
    await fs.writeFile(path.join(dist, 'assets', 'noise-abc.wasm'), randomBytes(4096));
    await fs.writeFile(path.join(dist, 'assets', 'font-abc.woff2'), script);

    const first = await precompressDir(dist, cache);
    expect(first).toMatchObject({ files: 2, written: 2, fromCache: 0 });
    expect(zlib.brotliDecompressSync(await fs.readFile(path.join(dist, 'assets', 'main-abc.js.br')))).toEqual(script);
    expect(zlib.gunzipSync(await fs.readFile(path.join(dist, 'assets', 'main-abc.js.gz')))).toEqual(script);
    await expect(fs.stat(path.join(dist, 'assets', 'noise-abc.wasm.br'))).rejects.toThrow();
    await expect(fs.stat(path.join(dist, 'assets', 'font-abc.woff2.br'))).rejects.toThrow();

    // A rebuild: the script is unchanged (served from the cache), the noise file is gone (its cache entries are pruned).
    await fs.rm(path.join(dist, 'assets', 'noise-abc.wasm'));
    await fs.rm(path.join(dist, 'assets', 'main-abc.js.br'));
    await fs.rm(path.join(dist, 'assets', 'main-abc.js.gz'));
    const second = await precompressDir(dist, cache);
    expect(second).toMatchObject({ files: 1, written: 2, fromCache: 2 });
    expect(await fs.readdir(cache)).toHaveLength(2);
  });
});
