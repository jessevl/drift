/**
 * @file bundleGuard.test.ts
 * @description Tests Drift's forbidden list (bundleGuard.ts) with Frameer's walk (`findForbidden`): a clean closure passes, and the editor, Excalidraw, the sync engine and the app shell are found through static imports, and not when they sit behind a lazy import or in a chunk the public entry cannot reach.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { findForbidden, type ChunkInfo } from '@frameer/build';
import { FORBIDDEN } from './bundleGuard';

const entry = /share\.html$/;

function chunk(fileName: string, moduleIds: string[], imports: string[] = [], dynamicImports: string[] = [], isEntry = false): ChunkInfo {
  return { fileName, moduleIds, imports, dynamicImports, entry: isEntry ? '/repo/frontend/share.html' : null };
}

describe('findForbidden', () => {
  it('passes a bundle of react, the share page and the viewers', () => {
    const chunks = [
      chunk('share.js', ['/repo/frontend/src/share/ShareApp.tsx', '/repo/frontend/src/app/DriftMark.tsx'], ['react.js'], ['pdf.js'], true),
      chunk('react.js', ['/repo/frontend/node_modules/react/index.js']),
      chunk('pdf.js', ['/repo/frontend/node_modules/pdfjs-dist/build/pdf.mjs']),
    ];
    expect(findForbidden(chunks, entry, FORBIDDEN)).toEqual([]);
  });

  it('finds the editor through static imports and ignores what only a lazy import reaches', () => {
    const chunks = [
      chunk('share.js', ['/repo/frontend/src/share/ShareApp.tsx'], ['vendor.js'], ['whiteboard.js'], true),
      chunk('vendor.js', ['/repo/frontend/node_modules/slate/dist/index.es.js', '/repo/frontend/src/page-editor/PageSurface.tsx']),
      chunk('whiteboard.js', ['/repo/frontend/node_modules/@excalidraw/excalidraw/index.js']),
    ];
    expect(findForbidden(chunks, entry, FORBIDDEN)).toEqual([
      'vendor.js: /repo/frontend/node_modules/slate/dist/index.es.js',
      'vendor.js: /repo/frontend/src/page-editor/PageSurface.tsx',
    ]);
  });

  it('fails a static import of the sync engine, PocketBase, Excalidraw or the editor, however deep', () => {
    const chunks = [
      chunk('share.js', ['/repo/frontend/src/share/ShareApp.tsx'], ['a.js'], [], true),
      chunk('a.js', ['/repo/frontend/src/lib/x.ts'], ['b.js']),
      chunk('b.js', ['/repo/frontend/src/sync/engine/engine.ts', '/repo/frontend/node_modules/pocketbase/dist/pocketbase.es.mjs', '/repo/frontend/node_modules/@excalidraw/excalidraw/index.js']),
    ];
    expect(findForbidden(chunks, entry, FORBIDDEN)).toHaveLength(3);
  });

  it('does not fail a lazy slot that reaches the editor', () => {
    const chunks = [
      chunk('share.js', ['/repo/frontend/src/share/ShareApp.tsx'], [], ['pageView.js'], true),
      chunk('pageView.js', ['/repo/frontend/src/page-editor/PageSurface.tsx']),
    ];
    expect(findForbidden(chunks, entry, FORBIDDEN)).toEqual([]);
  });

  it('finds the app shell and the PocketBase client, but not the Drift mark', () => {
    const chunks = [
      chunk('share.js', ['/repo/frontend/src/app/DriftMark.tsx', '/repo/frontend/src/app/shell/Rail.tsx', '/repo/frontend/src/api/client.ts', '/repo/frontend/node_modules/pocketbase/dist/pocketbase.es.mjs'], [], [], true),
    ];
    expect(findForbidden(chunks, entry, FORBIDDEN)).toHaveLength(3);
  });

  it('ignores chunks the public entry cannot reach (the app has its own bundle)', () => {
    const chunks = [chunk('share.js', ['/repo/frontend/src/share/ShareApp.tsx'], [], [], true), chunk('app.js', ['/repo/frontend/src/page-editor/PageSurface.tsx'])];
    expect(findForbidden(chunks, entry, FORBIDDEN)).toEqual([]);
  });
});
