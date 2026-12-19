/**
 * @file reconcile.test.ts
 * @description Tests the offline reconcile: it downloads what the marks cover and the device lacks, picks up files added later, evicts what no mark covers, keeps blobs another workspace still needs, never evicts after a failed listing, and reports progress.
 */
import { describe, expect, it, vi } from 'vitest';
import type { OfflineFile } from '@/api/offlineApi';
import { makeItem } from '@/test-utils/items';
import type { OfflineFileRow, OfflineMark } from './offlineIndex';
import { reconcile, rowId, type ReconcileDeps } from './reconcile';

const file = (n: number): OfflineFile => ({ id: `f${n}`, name: `file ${n}.pdf`, path: '/trip/', size: 100 * n, mime: 'application/pdf', updated: '', sha: `sha${n}` });

function setup(options: { files: Record<string, OfflineFile[][]>; present?: string[]; rows?: OfflineFileRow[]; failListing?: string; failDownload?: string }) {
  const bucket = new Set(options.present ?? []);
  const rows = new Map((options.rows ?? []).map((row) => [row.id, row]));
  let marks: OfflineMark[] = [];
  const deps: ReconcileDeps = {
    listMarks: async () => Object.keys(options.files).map((id) => makeItem({ id, type: 'folder', name: id })),
    listFiles: (id) =>
      (async function* () {
        if (id === options.failListing) throw new Error('offline');
        for (const page of options.files[id] ?? []) yield page;
      })(),
    download: vi.fn(async (sha: string) => (sha === options.failDownload ? new Response(null, { status: 500 }) : new Response(`bytes of ${sha}`))),
    bucket: {
      keys: async () => [...bucket],
      put: async (sha) => void bucket.add(sha),
      delete: async (sha) => void bucket.delete(sha),
    },
    index: {
      readMarks: async () => marks,
      writeMarks: async (_workspace, next) => void (marks = next),
      readFiles: async (workspace) => [...rows.values()].filter((row) => row.workspace === workspace),
      putFile: async (row) => void rows.set(row.id, row),
      deleteFile: async (id) => void rows.delete(id),
      sharedElsewhere: async (sha, workspace) => [...rows.values()].some((row) => row.sha === sha && row.workspace !== workspace),
    },
  };
  return { deps, bucket, rows, marks: () => marks };
}

const row = (workspace: string, sha: string): OfflineFileRow => ({ id: rowId(workspace, sha), workspace, sha, size: 1, name: sha, mime: '', itemIds: [], at: 0 });

describe('reconcile', () => {
  it('downloads the files every page of every mark lists, and records the marks', async () => {
    const { deps, bucket, rows, marks } = setup({ files: { trip: [[file(1), file(2)], [file(3)]], other: [[file(4)]] } });
    const result = await reconcile('w', deps);
    expect(result).toEqual({ downloaded: 4, removed: 0, failed: 0, complete: true });
    expect([...bucket].sort()).toEqual(['sha1', 'sha2', 'sha3', 'sha4']);
    expect(rows.size).toBe(4);
    expect(marks().map((m) => m.id).sort()).toEqual(['other', 'trip']);
  });

  it('downloads only what is missing and picks up files added to a folder later', async () => {
    const first = setup({ files: { trip: [[file(1)]] } });
    await reconcile('w', first.deps);
    const next = setup({ files: { trip: [[file(1), file(2)]] }, present: ['sha1'], rows: [row('w', 'sha1')] });
    const result = await reconcile('w', next.deps);
    expect(result.downloaded).toBe(1);
    expect(next.deps.download).toHaveBeenCalledTimes(1);
    expect(next.deps.download).toHaveBeenCalledWith('sha2');
  });

  it('evicts files no mark covers any more', async () => {
    const { deps, bucket, rows } = setup({ files: { trip: [[file(1)]] }, present: ['sha1', 'sha9'], rows: [row('w', 'sha1'), row('w', 'sha9')] });
    const result = await reconcile('w', deps);
    expect(result.removed).toBe(1);
    expect([...bucket]).toEqual(['sha1']);
    expect([...rows.keys()]).toEqual([rowId('w', 'sha1')]);
  });

  it('keeps a blob that another workspace still needs', async () => {
    const { deps, bucket } = setup({ files: {}, present: ['shared'], rows: [row('w', 'shared'), row('v', 'shared')] });
    await reconcile('w', deps);
    expect(bucket.has('shared')).toBe(true);
  });

  it('never evicts after a listing failed', async () => {
    const { deps, bucket } = setup({ files: { trip: [[file(1)]], broken: [] }, failListing: 'broken', present: ['sha1', 'sha9'], rows: [row('w', 'sha1'), row('w', 'sha9')] });
    const result = await reconcile('w', deps);
    expect(result.complete).toBe(false);
    expect(result.removed).toBe(0);
    expect(bucket.has('sha9')).toBe(true);
  });

  it('counts failed downloads and carries on with the rest', async () => {
    const { deps, bucket } = setup({ files: { trip: [[file(1), file(2), file(3)]] }, failDownload: 'sha2' });
    const result = await reconcile('w', deps);
    expect(result).toMatchObject({ downloaded: 2, failed: 1 });
    expect([...bucket].sort()).toEqual(['sha1', 'sha3']);
  });

  it('reports progress up to the total', async () => {
    const { deps } = setup({ files: { trip: [[file(1), file(2)]] } });
    const seen: number[] = [];
    await reconcile('w', deps, (p) => seen.push(p.done));
    expect(seen[0]).toBe(0);
    expect(seen.at(-1)).toBe(2);
  });
});
