/**
 * @file precompress.ts
 * @description The build step that writes a brotli (`.br`) and a gzip (`.gz`) copy next to every compressible file of the build (scripts, styles, WebAssembly, JSON, SVG), so the Go server can send the smaller one without compressing on each request (backend/internal/server/static.go picks by Accept-Encoding). The in-browser office editor's WebAssembly is the reason: the Word engine is 23 MB raw and about 6 MB as brotli.
 *
 * Brotli at its best setting takes about 50 s for the Word engine, so each result is kept in `node_modules/.cache/drift-precompress` under the hash of the input: a rebuild with unchanged engines costs nothing, and entries no build used are deleted at the end. A copy that is not at least 10 % smaller than the file is not written.
 * Used by: vite.config.ts (production build only). Tested in precompress.test.ts.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type { Plugin } from 'vite';

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

/** Extensions worth compressing; fonts, images and `.zst` are compressed already. */
const COMPRESSIBLE = new Set(['.js', '.mjs', '.css', '.wasm', '.json', '.svg', '.html', '.webmanifest', '.txt']);
/** Below this a compressed copy saves less than its own request overhead. */
const MIN_BYTES = 1024;
/** A copy is kept only when it is at most this fraction of the original. */
const MAX_RATIO = 0.9;

export type Encoding = 'br' | 'gz';

/** Whether a file of the build gets compressed copies. */
export function isCompressible(file: string, size: number): boolean {
  return size >= MIN_BYTES && COMPRESSIBLE.has(path.extname(file).toLowerCase());
}

/** The compressed bytes of `input`: brotli at quality 11 with a large window, gzip at level 9. */
export function compress(input: Buffer, encoding: Encoding): Promise<Buffer> {
  if (encoding === 'gz') return gzip(input, { level: 9 });
  return brotli(input, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [zlib.constants.BROTLI_PARAM_LGWIN]: 24,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: input.length,
    },
  });
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
}

export interface PrecompressReport {
  files: number;
  written: number;
  fromCache: number;
}

/** Writes `.br` and `.gz` next to the compressible files under `dir`, reusing and pruning the cache in `cacheDir`. */
export async function precompressDir(dir: string, cacheDir: string): Promise<PrecompressReport> {
  await fs.mkdir(cacheDir, { recursive: true });
  const used = new Set<string>();
  const report: PrecompressReport = { files: 0, written: 0, fromCache: 0 };
  const files = [];
  for (const file of await listFiles(dir)) {
    if (file.endsWith('.br') || file.endsWith('.gz')) continue;
    const { size } = await fs.stat(file);
    if (isCompressible(file, size)) files.push({ file, size });
  }
  // Largest first, all at once: zlib's async calls run on libuv's thread pool, so the big engines compress side by side.
  files.sort((a, b) => b.size - a.size);
  await Promise.all(
    files.map(async ({ file, size }) => {
      report.files += 1;
      const input = await fs.readFile(file);
      const key = createHash('sha256').update(input).digest('hex').slice(0, 40);
      for (const encoding of ['br', 'gz'] as const) {
        const cached = path.join(cacheDir, `${key}.${encoding}`);
        used.add(cached);
        let output: Buffer;
        try {
          output = await fs.readFile(cached);
          report.fromCache += 1;
        } catch {
          output = await compress(input, encoding);
          await fs.writeFile(cached, output);
        }
        if (output.length > size * MAX_RATIO) continue;
        await fs.writeFile(`${file}.${encoding}`, output);
        report.written += 1;
      }
    }),
  );
  for (const entry of await fs.readdir(cacheDir)) {
    const full = path.join(cacheDir, entry);
    if (!used.has(full)) await fs.rm(full, { force: true });
  }
  return report;
}

/** Vite plugin: precompress the output directory once the bundle (and the service worker) is written. */
export function precompress(cacheDir: string): Plugin {
  let outDir = 'dist';
  return {
    name: 'drift-precompress',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      async handler() {
        const started = Date.now();
        const report = await precompressDir(outDir, cacheDir);
        this.info(`precompressed ${report.files} files (${report.written} copies, ${report.fromCache} from cache) in ${Date.now() - started} ms`);
      },
    },
  };
}
