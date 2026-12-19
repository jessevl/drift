/**
 * @file UploadManager.test.ts
 * @description Tests the upload manager with a fake server: folder creation, batches of small files, three big uploads at a time, conflicts (one at a time and with "apply to all"), pause, resume and cancel, the offline queue and restoring after a reload.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TusRequest, UploadOutcome } from '@/api/uploadsApi';
import { useUploadStore } from '@/stores/uploadStore';
import type { QueuedFile } from '@/sync/offlineDb';
import type { Picked } from './collect';
import { CONCURRENCY, UploadManager, type UploadDeps } from './UploadManager';

const MB = 1024 * 1024;
/** vi.waitFor with room for a loaded machine: the default 1 s is a timing assumption, and these tests wait on state. */
const settle = (check: () => void) => vi.waitFor(check, { timeout: 15_000 });
const target = { workspace: 'w1', parent: 'root1' };

function file(name: string, size = 10): File {
  return new File([new Uint8Array(size)], name);
}

/** A file of `size` bytes that does not allocate them. */
function bigFile(name: string, size: number): File {
  const f = new File([''], name);
  Object.defineProperty(f, 'size', { value: size });
  return f;
}

const pick = (files: File[], dir = ''): Picked => ({ files: files.map((f) => ({ file: f, dir })), dirs: dir ? [dir] : [] });

interface FakeTus {
  request: TusRequest;
  started: number;
  aborted: number;
  terminated: number;
}

function setup(overrides: Partial<UploadDeps> = {}) {
  const tus: FakeTus[] = [];
  let online = true;
  const persisted = new Map<string, QueuedFile>();
  const deps = {
    ensureFolders: vi.fn(async (_ws: string, parent: string, paths: readonly string[]) => Object.fromEntries(paths.map((p) => [p, `${parent}/${p}`]))),
    postBatch: vi.fn(async (_ws: string, _parent: string, _conflict: string, files: readonly File[]): Promise<UploadOutcome[]> => files.map((f) => ({ name: f.name, status: 'created', item: `item-${f.name}` }))),
    createTusUpload: vi.fn((request: TusRequest) => {
      const fake: FakeTus = { request, started: 0, aborted: 0, terminated: 0 };
      tus.push(fake);
      return {
        start: () => void fake.started++,
        abort: async () => void fake.aborted++,
        terminate: async () => void fake.terminated++,
      };
    }),
    persist: vi.fn(async (entry: Omit<QueuedFile, 'kind' | 'sha' | 'createdAt' | 'attempts'>) => {
      persisted.set(entry.id, { ...entry, kind: 'file', sha: '', createdAt: 0, attempts: 0 });
    }),
    unpersist: vi.fn(async (ids: readonly string[]) => ids.forEach((id) => persisted.delete(id))),
    listPersisted: vi.fn(async () => [...persisted.values()]),
    isOnline: () => online,
    ...overrides,
  } as UploadDeps;
  const manager = new UploadManager(deps);
  return { manager, deps, tus, persisted, setOnline: (value: boolean) => (online = value) };
}

const statuses = (m: UploadManager) => Object.values(m.statuses());
const count = (m: UploadManager, status: string) => statuses(m).filter((s) => s === status).length;

beforeEach(() => {
  useUploadStore.getState().reset();
});

describe('small files', () => {
  it('go out in batches of at most 50 and arrive done', async () => {
    const { manager, deps } = setup();
    const files = Array.from({ length: 120 }, (_, i) => file(`f${i}.txt`));
    await manager.add(pick(files), target);
    await settle(() => expect(count(manager, 'done')).toBe(120));

    const sizes = vi.mocked(deps.postBatch).mock.calls.map((call) => call[3].length).sort((a, b) => b - a);
    expect(sizes).toEqual([50, 50, 20]);
    expect(vi.mocked(deps.postBatch).mock.calls.every((call) => call[2] === 'ask' && call[1] === 'root1')).toBe(true);
    manager.flush();
    expect(Object.values(useUploadStore.getState().tasks).every((t) => t.status === 'done' && t.itemId)).toBe(true);
  });

  it('stay under 32 MB per request', async () => {
    const { manager, deps } = setup();
    const files = Array.from({ length: 12 }, (_, i) => bigFile(`p${i}.jpg`, 3 * MB));
    await manager.add(pick(files), target);
    await settle(() => expect(count(manager, 'done')).toBe(12));
    for (const call of vi.mocked(deps.postBatch).mock.calls) {
      expect(call[3].reduce((sum, f) => sum + f.size, 0)).toBeLessThanOrEqual(31 * MB);
    }
  });

  it('create the folders of a picked folder first and upload each file into its own', async () => {
    const { manager, deps } = setup();
    const picked: Picked = {
      files: [
        { file: file('a.txt'), dir: 'Photos' },
        { file: file('b.txt'), dir: 'Photos/2024' },
      ],
      dirs: ['Photos', 'Photos/2024'],
    };
    await manager.add(picked, target);
    await settle(() => expect(count(manager, 'done')).toBe(2));
    expect(deps.ensureFolders).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deps.ensureFolders).mock.calls[0]?.[2]).toEqual(['Photos', 'Photos/2024']);
    const parents = vi.mocked(deps.postBatch).mock.calls.map((call) => call[1]).sort();
    expect(parents).toEqual(['root1/Photos', 'root1/Photos/2024']);
  });

  it('create the folders of a pick that holds only empty folders', async () => {
    const { manager, deps } = setup();
    await manager.add({ files: [], dirs: ['Empty'] }, target);
    expect(deps.ensureFolders).toHaveBeenCalledWith('w1', 'root1', ['Empty']);
  });

  it('fail together with the server message when the request is refused', async () => {
    const { manager } = setup({
      postBatch: vi.fn(async () => {
        throw Object.assign(new Error('Not enough storage'), { status: 413 });
      }),
    });
    await manager.add(pick([file('a.txt'), file('b.txt')]), target);
    await settle(() => expect(count(manager, 'failed')).toBe(2));
    manager.flush();
    expect(Object.values(useUploadStore.getState().tasks)[0]?.error).toBe('Not enough storage');
  });

  it('can be retried after a failure', async () => {
    let fail = true;
    const { manager, deps } = setup({
      postBatch: vi.fn(async (_w: string, _p: string, _c: string, files: readonly File[]) => {
        if (fail) throw Object.assign(new Error('Not enough storage'), { status: 413 });
        return files.map((f) => ({ name: f.name, status: 'created' as const, item: 'x' }));
      }),
    });
    await manager.add(pick([file('a.txt')]), target);
    await settle(() => expect(count(manager, 'failed')).toBe(1));
    fail = false;
    manager.retryTask(Object.keys(manager.statuses())[0] ?? '');
    await settle(() => expect(count(manager, 'done')).toBe(1));
    expect(deps.postBatch).toHaveBeenCalledTimes(2);
  });
});

describe('big files', () => {
  it('upload three at a time, and the next starts when one finishes', async () => {
    const { manager, tus } = setup();
    await manager.add(pick(Array.from({ length: 5 }, (_, i) => bigFile(`v${i}.mov`, 50 * MB))), target);
    expect(tus).toHaveLength(CONCURRENCY);
    expect(tus.every((t) => t.started === 1)).toBe(true);

    tus[0]?.request.onProgress(10 * MB, 50 * MB);
    tus[0]?.request.onDone({ name: 'v0.mov', status: 'created', item: 'i0' });
    expect(tus).toHaveLength(CONCURRENCY + 1);
    expect(count(manager, 'done')).toBe(1);
    expect(count(manager, 'uploading')).toBe(3);
  });

  it('send the destination, name and conflict mode with the upload', async () => {
    const { manager, tus } = setup();
    await manager.add(pick([bigFile('movie.mov', 20 * MB)], 'Clips'), target);
    expect(tus[0]?.request).toMatchObject({ workspace: 'w1', parent: 'root1/Clips', name: 'movie.mov', conflict: 'ask' });
  });

  it('are kept on the device while they upload, and forgotten when done', async () => {
    vi.useFakeTimers();
    try {
      const { manager, tus, persisted } = setup();
      await manager.add(pick([bigFile('movie.mov', 20 * MB)]), target);
      expect(persisted.size).toBe(1);
      tus[0]?.request.onDone({ name: 'movie.mov', status: 'created', item: 'i1' });
      await vi.advanceTimersByTimeAsync(600);
      expect(persisted.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('pause and resume where the server left off', async () => {
    const { manager, tus } = setup();
    await manager.add(pick([bigFile('a.mov', 20 * MB), bigFile('b.mov', 20 * MB)]), target);
    manager.pauseAll();
    expect(tus.map((t) => t.aborted)).toEqual([1, 1]);
    expect(count(manager, 'paused')).toBe(2);
    expect(useUploadStore.getState().paused).toBe(true);

    manager.resumeAll();
    expect(useUploadStore.getState().paused).toBe(false);
    expect(tus).toHaveLength(4); // each task starts a new tus run, which resumes from the stored offset
    expect(count(manager, 'uploading')).toBe(2);
  });

  it('stop for good when cancelled, and the server is told to delete the partial upload', async () => {
    const { manager, tus } = setup();
    await manager.add(pick([bigFile('a.mov', 20 * MB)]), target);
    manager.cancelTask(Object.keys(manager.statuses())[0] ?? '');
    expect(tus[0]?.terminated).toBe(1);
    expect(count(manager, 'cancelled')).toBe(1);
  });

  it('report a refusal with its message', async () => {
    const { manager, tus } = setup();
    await manager.add(pick([bigFile('a.mov', 20 * MB)]), target);
    tus[0]?.request.onError({ message: 'Not enough storage: this upload needs 20 MB', status: 413 });
    manager.flush();
    expect(Object.values(useUploadStore.getState().tasks)[0]).toMatchObject({ status: 'failed', error: 'Not enough storage: this upload needs 20 MB' });
  });
});

describe('name conflicts', () => {
  const taken = (name: string): UploadOutcome => ({ name, status: 'error', code: 409, error: 'exists' });

  it('wait for an answer, then go again with the chosen mode', async () => {
    const postBatch = vi.fn(async (_w: string, _p: string, conflict: string, files: readonly File[]): Promise<UploadOutcome[]> =>
      files.map((f) => (conflict === 'ask' ? taken(f.name) : { name: `${f.name} (2)`, status: 'created' as const, item: 'i' })),
    );
    const { manager } = setup({ postBatch });
    await manager.add(pick([file('a.txt')]), target);
    await settle(() => expect(count(manager, 'conflict')).toBe(1));

    const id = Object.keys(manager.statuses())[0] ?? '';
    manager.resolveConflict(id, 'suffix');
    await settle(() => expect(count(manager, 'done')).toBe(1));
    expect(postBatch.mock.calls.map((c) => c[2])).toEqual(['ask', 'suffix']);
    manager.flush();
    expect(useUploadStore.getState().tasks[id]?.finalName).toBe('a.txt (2)');
  });

  it('skip leaves the file out without another request', async () => {
    const postBatch = vi.fn(async (_w: string, _p: string, _c: string, files: readonly File[]) => files.map((f) => taken(f.name)));
    const { manager } = setup({ postBatch });
    await manager.add(pick([file('a.txt')]), target);
    await settle(() => expect(count(manager, 'conflict')).toBe(1));
    manager.resolveConflict(Object.keys(manager.statuses())[0] ?? '', 'skip');
    expect(count(manager, 'skipped')).toBe(1);
    expect(postBatch).toHaveBeenCalledTimes(1);
  });

  it('apply to all settles the waiting ones and the ones that come later', async () => {
    const postBatch = vi.fn(async (_w: string, _p: string, conflict: string, files: readonly File[]): Promise<UploadOutcome[]> =>
      files.map((f) => (conflict === 'ask' ? taken(f.name) : { name: f.name, status: 'replaced' as const, item: 'i' })),
    );
    const { manager } = setup({ postBatch });
    await manager.add(pick([file('a.txt'), file('b.txt'), file('c.txt')]), target);
    await settle(() => expect(count(manager, 'conflict')).toBe(3));

    manager.resolveConflict(Object.keys(manager.statuses())[0] ?? '', 'replace', true);
    await settle(() => expect(count(manager, 'done')).toBe(3));
    expect(useUploadStore.getState().sessionConflict).toBeNull(); // forgotten once everything is settled

    // While a decision is remembered, new files do not ask. Remember one again and add a file.
    useUploadStore.getState().setSessionConflict('replace');
    await manager.add(pick([file('d.txt')]), target);
    expect(postBatch.mock.calls.at(-1)?.[2]).toBe('replace');
  });

  it('offers Undo after an apply-to-all replace of several files', async () => {
    const postBatch = vi.fn(async (_w: string, _p: string, conflict: string, files: readonly File[]): Promise<UploadOutcome[]> =>
      files.map((f, i) => (conflict === 'ask' ? taken(f.name) : { name: f.name, status: 'replaced' as const, item: `i${i}` })),
    );
    const { manager } = setup({ postBatch });
    await manager.add(pick([file('a.txt'), file('b.txt')]), target);
    await settle(() => expect(count(manager, 'conflict')).toBe(2));
    manager.resolveConflict(Object.keys(manager.statuses())[0] ?? '', 'replace', true);
    await settle(() => expect(count(manager, 'done')).toBe(2));
    const { useToastStore } = await import('@frameer/components');
    expect(useToastStore.getState().toasts.map((t: { message: string }) => t.message)).toContain('Replaced 2 files');
  });

  it('are asked for tus uploads too, when the server refuses the name before the first byte', async () => {
    const { manager, tus } = setup();
    await manager.add(pick([bigFile('a.mov', 20 * MB)]), target);
    tus[0]?.request.onError({ message: 'exists', status: 409 });
    expect(count(manager, 'conflict')).toBe(1);

    manager.resolveConflict(Object.keys(manager.statuses())[0] ?? '', 'replace');
    expect(tus).toHaveLength(2);
    expect(tus[1]?.request.conflict).toBe('replace');
  });
});

describe('offline', () => {
  it('keeps files picked offline on the device and uploads them when the network is back', async () => {
    const { manager, deps, persisted, setOnline } = setup();
    setOnline(false);
    await manager.add(pick([file('a.txt'), bigFile('b.mov', 20 * MB)], 'Trip'), target);
    expect(count(manager, 'offline')).toBe(2);
    expect(persisted.size).toBe(2); // small files too: nothing else holds them
    expect(deps.ensureFolders).not.toHaveBeenCalled();
    expect(deps.postBatch).not.toHaveBeenCalled();

    setOnline(true);
    manager.goOnline();
    await settle(() => expect(deps.ensureFolders).toHaveBeenCalled());
    await settle(() => expect(count(manager, 'done')).toBe(1));
    expect(deps.createTusUpload).toHaveBeenCalledTimes(1);
  });

  it('stops running tus uploads when the network drops and continues them when it returns', async () => {
    const { manager, tus, setOnline } = setup();
    await manager.add(pick([bigFile('a.mov', 20 * MB)]), target);
    setOnline(false);
    manager.goOffline();
    expect(tus[0]?.aborted).toBe(1);
    expect(count(manager, 'offline')).toBe(1);

    setOnline(true);
    manager.goOnline();
    expect(tus).toHaveLength(2);
    expect(count(manager, 'uploading')).toBe(1);
  });
});

describe('restore', () => {
  it('a reload mid-queue brings back the small files that had not gone yet, not only the big ones', async () => {
    // The batch request never answers: the page is reloaded while the photos wait.
    const first = setup({ postBatch: vi.fn(() => new Promise<UploadOutcome[]>(() => undefined)) });
    await first.manager.add(pick([file('a.jpg'), file('b.jpg'), file('c.jpg'), bigFile('d.mov', 20 * MB)]), target);
    await settle(() => expect(first.persisted.size).toBe(4));

    const second = setup();
    for (const [id, row] of first.persisted) second.persisted.set(id, row);
    await second.manager.restore();
    await settle(() => expect(count(second.manager, 'done')).toBe(3));
    expect(second.tus).toHaveLength(1);
  });

  it('a file that finishes before its device copy is written leaves no copy behind for the next reload', async () => {
    vi.useFakeTimers();
    try {
      let finishWrite = () => undefined as void;
      const { manager, persisted, deps } = setup();
      const store = deps.persist;
      deps.persist = vi.fn((entry) => new Promise<void>((resolve) => (finishWrite = () => void store(entry).then(resolve))));
      await manager.add(pick([file('a.jpg')]), target);
      await vi.advanceTimersByTimeAsync(600); // uploaded and forgotten while the write is still pending
      expect(count(manager, 'done')).toBe(1);
      finishWrite();
      await vi.advanceTimersByTimeAsync(10);
      expect(persisted.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('brings back files stored on the device and uploads them', async () => {
    const first = setup();
    first.setOnline(false);
    await first.manager.add(pick([bigFile('a.mov', 20 * MB)], 'Trip'), target);

    // A new page load: a fresh manager over the same device storage.
    const second = setup();
    for (const [id, row] of first.persisted) second.persisted.set(id, row);
    await second.manager.restore();
    expect(second.deps.ensureFolders).toHaveBeenCalledWith('w1', 'root1', ['Trip']);
    expect(second.tus).toHaveLength(1);
    expect(second.tus[0]?.request).toMatchObject({ name: 'a.mov', parent: 'root1/Trip' });
  });
});

describe('the tray state', () => {
  it('reaches the store in batches, not once per change', async () => {
    vi.useFakeTimers();
    try {
      const { manager, tus } = setup();
      await manager.add(pick([bigFile('a.mov', 20 * MB)]), target);
      const patch = vi.spyOn(useUploadStore.getState(), 'patch');
      for (let i = 1; i <= 100; i++) tus[0]?.request.onProgress(i * 1000, 20 * MB);
      expect(patch).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(150);
      expect(patch).toHaveBeenCalledTimes(1);
      expect(Object.values(useUploadStore.getState().tasks)[0]?.sent).toBe(100_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears finished files but keeps failed ones', async () => {
    const { manager } = setup({
      postBatch: vi.fn(async (_w: string, _p: string, _c: string, files: readonly File[]) =>
        files.map((f) => (f.name === 'bad.txt' ? { name: f.name, status: 'error' as const, code: 400, error: 'Invalid name' } : { name: f.name, status: 'created' as const, item: 'i' })),
      ),
    });
    await manager.add(pick([file('good.txt'), file('bad.txt')]), target);
    await settle(() => expect(count(manager, 'done') + count(manager, 'failed')).toBe(2));
    manager.clearFinished();
    expect(Object.values(useUploadStore.getState().tasks).map((t) => t.status)).toEqual(['failed']);
  });
});
