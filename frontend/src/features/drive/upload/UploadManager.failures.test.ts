/**
 * @file UploadManager.failures.test.ts
 * @description Tests the upload manager when things go wrong: lost connections, a server that restarts, a session that ends, full storage, files a proxy or the server chokes on, files that changed on the disk, reloads in the middle, and pausing and cancelling batches; and that files that are there already are not sent.
 * Used by: Vitest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UploadError, type KnownFile, type KnownQuery } from '@/api/uploadBatch';
import type { UploadOutcome } from '@/api/uploadsApi';
import { useUploadStore } from '@/stores/uploadStore';
import { summarize } from '@/stores/selectors/uploads';
import { taskIdOf } from './deviceCopies';
import type { UploadDeps } from './uploadDeps';
import type { UploadManager } from './UploadManager';
import { bigFile, count, file, MB, pick, setup, target } from './uploadTestKit';

const created = (f: File): UploadOutcome => ({ name: f.name, status: 'created', item: `item-${f.name}` });
type Send = UploadDeps['postBatch'];
const store = () => useUploadStore.getState();
/** Lets promises settle and `ms` go by. */
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const errors = (manager: UploadManager) => {
  manager.flush();
  return Object.values(store().tasks).flatMap((t) => t.error ?? []);
};
const files = (n: number, name = 'f') => Array.from({ length: n }, (_, i) => file(`${name}${i}.jpg`));

beforeEach(() => {
  store().reset();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('a server that does not answer', () => {
  it('fails no file: the uploads wait, ask at growing intervals and go on by themselves', async () => {
    let up = false;
    const probe = vi.fn(async () => up);
    const postBatch = vi.fn<Send>(async (_w, _p, _c, sent) => {
      if (!up) throw new UploadError('The connection was lost');
      return sent.map(created);
    });
    const { manager } = setup({ probe, postBatch });
    await manager.add(pick(files(120)), target);
    await pass();
    expect(store().hold).toBe('server');
    expect(count(manager, 'queued')).toBe(120);
    expect(postBatch).toHaveBeenCalledTimes(3); // the three that were on their way, not one failing batch after the other

    await pass(10 * 60_000);
    expect(count(manager, 'failed')).toBe(0);
    expect(probe.mock.calls.length).toBeGreaterThan(5);
    expect(probe.mock.calls.length).toBeLessThan(25); // about one a minute in the end

    up = true;
    await pass(90_000);
    expect(count(manager, 'done')).toBe(120);
    expect(store().hold).toBeNull();
  });

  it('counts a proxy that answers for a server that is away as no answer', async () => {
    let away = true;
    const postBatch = vi.fn<Send>(async (_w, _p, _c, sent) => {
      if (away) throw new UploadError('', 502);
      return sent.map(created);
    });
    const { manager } = setup({ postBatch });
    await manager.add(pick(files(2)), target);
    await pass();
    expect(store().hold).toBe('server');
    away = false;
    await pass(3000);
    expect(count(manager, 'done')).toBe(2);
  });

  it('goes on at once when the user comes back to the page', async () => {
    let up = false;
    const { manager } = setup({ probe: async () => up, postBatch: vi.fn<Send>(async (_w, _p, _c, sent) => (up ? sent.map(created) : Promise.reject(new UploadError('lost')))) });
    await manager.add(pick(files(1)), target);
    await pass(120_000);
    up = true;
    manager.wake();
    await pass();
    expect(count(manager, 'done')).toBe(1);
  });

  it('makes the folders later when it was away for those', async () => {
    let up = false;
    const { manager, deps } = setup({
      probe: async () => up,
      ensureFolders: vi.fn(async (_w: string, parent: string, paths: readonly string[]) => {
        if (!up) throw Object.assign(new Error('Something went wrong'), { status: 0 });
        return Object.fromEntries(paths.map((p) => [p, `${parent}/${p}`]));
      }),
    });
    await manager.add(pick(files(3), 'Trip'), target);
    expect(count(manager, 'preparing')).toBe(3);
    up = true;
    await pass(10_000);
    expect(count(manager, 'done')).toBe(3);
    expect(vi.mocked(deps.postBatch).mock.calls[0]?.[1]).toBe('root1/Trip');
  });

  it('sends a file again under the same id, so an answer that got lost does not store it twice', async () => {
    let first = true;
    const ids: Array<readonly string[] | undefined> = [];
    const { manager } = setup({
      postBatch: vi.fn<Send>(async (_w, _p, _c, sent, options) => {
        ids.push(options?.ids);
        if (first) {
          first = false;
          throw new UploadError('The connection was lost');
        }
        return sent.map(created);
      }),
    });
    await manager.add(pick(files(2)), target);
    await pass(5000);
    expect(ids).toHaveLength(2);
    expect(ids[1]).toEqual(ids[0]);
    expect(ids[0]).toEqual(Object.keys(manager.statuses()));
  });

  it('continues big files too, and takes one that stands still for broken', async () => {
    const { manager, tus } = setup();
    await manager.add(pick([bigFile('a.mov', 50 * MB)]), target);
    tus[0]?.request.onError({ message: '', status: undefined });
    await pass();
    expect(count(manager, 'queued')).toBe(1);
    await pass(3000);
    expect(tus).toHaveLength(2);

    tus[1]?.request.onProgress(20 * MB, 50 * MB);
    await pass(110_000); // not a byte, not an error
    expect(tus[1]?.aborted).toBe(1);
    expect(tus).toHaveLength(3);

    tus[2]?.request.onProgress(50 * MB, 50 * MB);
    await pass(5 * 60_000); // all sent: the server is storing it
    expect(tus[2]?.aborted).toBe(0);
    tus[2]?.request.onDone(created(file('a.mov')));
    expect(count(manager, 'done')).toBe(1);
  });
});

describe('one file that breaks its request', () => {
  it('ends up failing alone when the server cannot store it', async () => {
    const { manager } = setup({
      postBatch: vi.fn<Send>(async (_w, _p, _c, sent) => {
        if (sent.some((f) => f.name === 'f7.jpg')) throw new UploadError('Something went wrong', 500);
        return sent.map(created);
      }),
    });
    await manager.add(pick(files(50)), target);
    await pass(1000);
    expect(count(manager, 'done')).toBe(49);
    expect(errors(manager)).toEqual(['Something went wrong']);
  });

  it('ends up failing alone when the connection breaks off on it while the server is fine', async () => {
    const { manager } = setup({
      postBatch: vi.fn<Send>(async (_w, _p, _c, sent) => {
        if (sent.some((f) => f.name === 'f3.jpg')) throw new UploadError('The connection was lost');
        return sent.map(created);
      }),
    });
    await manager.add(pick(files(10)), target);
    await pass(10 * 60_000);
    expect(count(manager, 'done')).toBe(9);
    expect(errors(manager)).toEqual(['The connection broke off each time this file was sent']);
  });

  it('fails at once, without holding the others, when it changed on the disk', async () => {
    const { manager } = setup({
      readable: async (f) => f.name !== 'f1.jpg',
      postBatch: vi.fn<Send>(async (_w, _p, _c, sent) => {
        if (sent.some((f) => f.name === 'f1.jpg')) throw new UploadError('The connection was lost');
        return sent.map(created);
      }),
    });
    await manager.add(pick(files(5)), target);
    await pass(500);
    expect(count(manager, 'done')).toBe(4);
    expect(errors(manager)[0]).toContain('changed or moved');
  });

  it('learns the size a proxy lets through', async () => {
    const sizes: number[] = [];
    const { manager } = setup({
      postBatch: vi.fn<Send>(async (_w, _p, _c, sent) => {
        const size = sent.reduce((sum, f) => sum + f.size, 0);
        sizes.push(size);
        if (size > 8 * MB) throw new UploadError('', 413);
        return sent.map(created);
      }),
    });
    await manager.add(pick(Array.from({ length: 60 }, (_, i) => bigFile(`p${i}.jpg`, 3 * MB))), target);
    await pass(1000);
    expect(count(manager, 'done')).toBe(60);
    expect(sizes.filter((size) => size > 8 * MB).length).toBeLessThan(12); // not half of all requests in vain
  });
});

describe('what only the user can solve', () => {
  it('waits for a new sign-in and then goes on', async () => {
    let signedIn = false;
    const { manager, deps } = setup({
      postBatch: vi.fn<Send>(async (_w, _p, _c, sent) => {
        if (!signedIn) throw new UploadError('The request requires valid record authorization token', 401);
        return sent.map(created);
      }),
    });
    await manager.add(pick(files(5)), target);
    await pass(60_000);
    expect(store().hold).toBe('signin');
    expect(deps.postBatch).toHaveBeenCalledTimes(1);
    signedIn = true;
    manager.signedIn();
    await pass();
    expect(count(manager, 'done')).toBe(5);
  });

  it('stops trying when the storage is full, and sends everything after the user resumes', async () => {
    let full = true;
    const { manager, deps } = setup({
      postBatch: vi.fn<Send>(async (_w, _p, _c, sent) => sent.map((f) => (full ? { name: f.name, status: 'error', code: 413, error: 'Not enough storage: 1 KB left' } : created(f)))),
    });
    await manager.add(pick(files(300)), target);
    await pass(60_000);
    expect(store().hold).toBe('full');
    expect(vi.mocked(deps.postBatch).mock.calls.length).toBeLessThanOrEqual(3);
    full = false;
    manager.resumeAll();
    await pass(1000);
    expect(count(manager, 'done')).toBe(300);
    expect(store().hold).toBeNull();
  });

  it('does not go round in circles when only refused files are left', async () => {
    const { manager, deps } = setup({ postBatch: vi.fn<Send>(async (_w, _p, _c, sent) => sent.map((f) => ({ name: f.name, status: 'error', code: 413, error: 'Not enough storage' }))) });
    await manager.add(pick(files(120)), target);
    await pass(1000);
    for (const [id, status] of Object.entries(manager.statuses())) if (status === 'queued') manager.cancelTask(id);
    await pass(60_000);
    expect(vi.mocked(deps.postBatch).mock.calls.length).toBeLessThanOrEqual(3);
    expect(store().hold).toBeNull();
  });
});

describe('pause and cancel', () => {
  it('stops batches in the middle, keeps the pause and sends them again on resume', async () => {
    const signals: AbortSignal[] = [];
    let answer = false;
    const { manager, deps } = setup({
      postBatch: vi.fn<Send>((_w, _p, _c, sent, options) => {
        if (options?.signal) signals.push(options.signal);
        return answer ? Promise.resolve(sent.map(created)) : new Promise((_, reject) => options?.signal?.addEventListener('abort', () => reject(new UploadError('stopped'))));
      }),
    });
    await manager.add(pick(files(200)), target);
    manager.pauseAll();
    await pass(60_000);
    expect(signals).toHaveLength(3);
    expect(signals.every((s) => s.aborted)).toBe(true);
    expect(count(manager, 'paused')).toBe(150);
    expect(count(manager, 'failed')).toBe(0);
    expect(store().hold).toBeNull();
    expect(vi.mocked(deps.session.save).mock.calls.at(-1)?.[0]).toMatchObject({ paused: true });

    answer = true;
    manager.resumeAll();
    await pass(1000);
    expect(count(manager, 'done')).toBe(200);
  });

  it('takes one file out of a batch and sends the others', async () => {
    let answer = false;
    const sent: string[][] = [];
    const { manager } = setup({
      postBatch: vi.fn<Send>((_w, _p, _c, group) => {
        sent.push(group.map((f) => f.name));
        return answer ? Promise.resolve(group.map(created)) : new Promise(() => undefined);
      }),
    });
    await manager.add(pick(files(3)), target);
    answer = true;
    manager.cancelTask(Object.keys(manager.statuses())[1] ?? '');
    await pass();
    expect(sent).toEqual([['f0.jpg', 'f1.jpg', 'f2.jpg'], ['f0.jpg', 'f2.jpg']]);
    expect(count(manager, 'done')).toBe(2);
    expect(count(manager, 'cancelled')).toBe(1);
  });

  it('cancels everything, failed files included, and forgets them on the device', async () => {
    const { manager, tus, persisted } = setup();
    await manager.add(pick(Array.from({ length: 5 }, (_, i) => bigFile(`v${i}.mov`, 9 * MB))), target);
    tus[0]?.request.onError({ message: 'No', status: 400 });
    await pass();
    manager.cancelAll();
    await pass(1000);
    expect(count(manager, 'cancelled')).toBe(5);
    expect(tus.slice(1).every((t) => t.terminated === 1)).toBe(true);
    expect(persisted.size).toBe(0);
  });

  it('retries a file whose folder was gone from the start, folder included', async () => {
    let there = false;
    const { manager, deps } = setup({ postBatch: vi.fn<Send>(async (_w, _p, _c, sent) => sent.map((f) => (there ? created(f) : { name: f.name, status: 'error', code: 404, error: 'Folder not found' }))) });
    await manager.add(pick(files(2), 'Trip'), target);
    await pass();
    expect(count(manager, 'failed')).toBe(2);
    there = true;
    manager.retryAll();
    await pass();
    expect(deps.ensureFolders).toHaveBeenCalledTimes(2);
    expect(count(manager, 'done')).toBe(2);
  });

  it('dismisses failed files for good', async () => {
    const { manager, persisted } = setup({ postBatch: vi.fn<Send>(async (_w, _p, _c, sent) => sent.map((f) => ({ name: f.name, status: 'error', code: 400, error: 'Invalid name' }))) });
    await manager.add(pick(files(2)), target);
    await pass();
    manager.dismissFailed();
    await pass(1000);
    expect(store().order).toEqual([]);
    expect(persisted.size).toBe(0);
  });
});

describe('files that are there already', () => {
  const photo = (name: string) => bigFile(name, 2 * MB);
  /** A folder with a.jpg (the same), b.jpg (same size, other bytes) and c.jpg (another size). */
  const known = vi.fn(async (_w: string, _p: string, asked: readonly KnownQuery[]): Promise<KnownFile[]> =>
    asked.map(({ name, sha256 }) => {
      if (name === 'a.jpg') return sha256 ? { state: 'same', item: 'item-a', name } : { state: 'maybe', item: 'item-a', name };
      if (name === 'b.jpg') return sha256 ? { state: 'taken', item: 'item-b', name } : { state: 'maybe', item: 'item-b', name };
      return name === 'c.jpg' ? { state: 'taken', item: 'item-c', name } : { state: 'new' };
    }),
  );
  beforeEach(() => void known.mockClear());

  it('are not sent; only what is new is, and only names with other contents are asked about', async () => {
    const { manager, deps } = setup({ known });
    await manager.add(pick(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'].map(photo)), target);
    await pass();
    expect(vi.mocked(deps.postBatch).mock.calls.map((call) => call[3].map((f) => f.name))).toEqual([['d.jpg']]);
    expect(count(manager, 'conflict')).toBe(2);
    expect(deps.hash).toHaveBeenCalledTimes(2); // only the two that could be the same are read
    expect(known.mock.calls[0]?.[2][0]?.modified).toBeTypeOf('number'); // which is what dates the photo
    manager.flush();
    const a = Object.values(store().tasks).find((t) => t.name === 'a.jpg');
    expect(a).toMatchObject({ status: 'skipped', already: true, itemId: 'item-a' });
  });

  it('are skipped with one answer, also those that come up later', async () => {
    const { manager, deps } = setup({ known, postBatch: vi.fn<Send>(async (_w, _p, _c, sent) => sent.map((f) => ({ name: f.name, status: 'error', code: 409, error: 'exists' }))) });
    await manager.add(pick([photo('b.jpg'), photo('c.jpg'), ...files(120)]), target);
    manager.resolveConflict(Object.entries(manager.statuses()).find(([, s]) => s === 'conflict')?.[0] ?? '', 'skip', true);
    await pass(1000);
    expect(count(manager, 'skipped')).toBe(122);
    expect(vi.mocked(deps.postBatch).mock.calls.length).toBe(3);
  });

  it('are left to the server when it cannot be asked, or the browser cannot hash', async () => {
    const { manager, deps } = setup({ known: vi.fn(async () => Promise.reject(Object.assign(new Error('Not found'), { status: 404 }))) });
    await manager.add(pick([photo('a.jpg')]), target);
    await pass();
    expect(count(manager, 'done')).toBe(1);
    expect(deps.postBatch).toHaveBeenCalledTimes(1);

    const second = setup({ known, hash: async () => null });
    await second.manager.add(pick([photo('a.jpg')]), target);
    await pass();
    expect(second.deps.postBatch).toHaveBeenCalledTimes(1);
  });
});

describe('a folder that was made a moment ago', () => {
  it('is waited for, however long it takes to reach the server', async () => {
    let ready = false;
    const { manager, deps } = setup({ folderReady: vi.fn(async () => ready) });
    await manager.add(pick(files(3)), target);
    await pass(5000);
    expect(deps.postBatch).not.toHaveBeenCalled();
    expect(count(manager, 'failed')).toBe(0);
    ready = true;
    await pass(60_000);
    expect(count(manager, 'done')).toBe(3);
  });
});

describe('a reload in the middle', () => {
  it('goes on with the same counts, the pause and the answer for conflicts', async () => {
    const first = setup({ postBatch: vi.fn<Send>(async (_w, _p, _c, sent) => (sent[0]?.name === 'f0.jpg' ? sent.map(created) : new Promise<never>(() => undefined))) });
    await first.manager.add(pick(files(120)), target);
    await pass(1000);
    store().setSessionConflict('skip');
    first.manager.pauseAll();
    await pass(1000);
    const record = vi.mocked(first.deps.session.save).mock.calls.at(-1)?.[0];
    expect(record).toMatchObject({ done: 50, skipped: 0, bytes: 500, paused: true, conflict: 'skip' });

    store().reset();
    const second = setup({ session: { owner: 'next', adopted: () => record ?? null, othersBusy: () => false, save: vi.fn(), clear: vi.fn() } });
    for (const [id, row] of first.persisted) second.persisted.set(id, row);
    await second.manager.restore();
    await pass();
    expect(second.deps.postBatch).not.toHaveBeenCalled();
    expect(store()).toMatchObject({ paused: true, sessionConflict: 'skip' });
    expect(summarize(Object.values(store().tasks), store().earlier)).toMatchObject({ total: 120, finished: 50 });

    second.manager.resumeAll();
    await pass(1000);
    expect(summarize(Object.values(store().tasks), store().earlier)).toMatchObject({ total: 120, done: 120 });
  });

  it('counts every file once, at whatever moment the page is reloaded', async () => {
    const first = setup({
      postBatch: vi.fn<Send>(async (_w, _p, _c, sent) => {
        const wait = 100 + 230 * (Number(sent[0]?.name.replace(/\D/g, '')) / 50);
        await new Promise((resolve) => setTimeout(resolve, wait));
        return sent.map(created);
      }),
    });
    await first.manager.add(pick(files(400)), target);
    for (let at = 0; at < 60; at++) {
      await pass(50);
      const record = vi.mocked(first.deps.session.save).mock.calls.at(-1)?.[0] ?? null;
      const waiting = [...first.persisted.keys()].filter((key) => !record?.over.includes(taskIdOf(key)));
      if (waiting.length === 0) break;
      expect((record?.done ?? 0) + waiting.length, `after ${at * 50} ms`).toBe(400);
    }
    await pass(3000);
    expect(first.persisted.size).toBe(0);
    expect(first.deps.session.clear).toHaveBeenCalled();
  });

  it('does not take up a file again that is counted already', async () => {
    const first = setup({ postBatch: vi.fn<Send>(() => new Promise(() => undefined)) });
    await first.manager.add(pick(files(3)), target);
    await pass(1000);
    const [over] = [...first.persisted.keys()].map(taskIdOf);

    store().reset();
    const adopted = { done: 1, skipped: 0, bytes: 10, paused: false, conflict: null, over: over ? [over] : [] };
    const second = setup({ session: { owner: 'next', adopted: () => adopted, othersBusy: () => false, save: vi.fn(), clear: vi.fn() } });
    for (const [key, row] of first.persisted) second.persisted.set(key, row);
    await second.manager.restore();
    await pass(1000);
    expect(summarize(Object.values(store().tasks), store().earlier)).toMatchObject({ total: 3, done: 3 });
    expect(second.persisted.size).toBe(0);
  });

  it('counts a file whose answer was missed as uploaded, not as one that was there already', async () => {
    const first = setup({ postBatch: vi.fn<Send>(() => new Promise(() => undefined)) });
    await first.manager.add(pick([0, 1, 2].map((n) => file(`f${n}.jpg`, MB))), target);
    await pass(1000);
    const [arrived] = [...first.persisted.values()];
    const id = taskIdOf(arrived?.id ?? '');

    store().reset();
    const second = setup({ known: vi.fn(async (_w: string, _p: string, asked: readonly KnownQuery[]): Promise<KnownFile[]> => asked.map(({ name }) => (name === arrived?.name ? { state: 'maybe', item: id, name } : { state: 'new' }))) });
    for (const [key, row] of first.persisted) second.persisted.set(key, row);
    await second.manager.restore();
    await pass(1000);
    expect(second.deps.hash).not.toHaveBeenCalled();
    expect(vi.mocked(second.deps.postBatch).mock.calls.flatMap(([, , , sent]) => sent)).toHaveLength(2);
    const summary = summarize(Object.values(store().tasks), store().earlier);
    expect(summary).toMatchObject({ total: 3, done: 3, skipped: 0, filesMoved: 2 });
  });

  it('says which files the browser had not kept, and takes them when they are picked again', async () => {
    const first = setup({ room: async () => 0, postBatch: vi.fn<Send>(() => new Promise(() => undefined)) });
    await first.manager.add(pick(files(2)), target);
    await pass();
    expect(first.manager.wouldLose()).toBe(true);

    store().reset();
    const second = setup();
    for (const [id, row] of first.persisted) second.persisted.set(id, row);
    await second.manager.restore();
    expect(count(second.manager, 'failed')).toBe(2);
    expect(errors(second.manager)[0]).toContain('Add it again');

    await second.manager.add(pick(files(2)), target);
    await pass(1000);
    expect(Object.values(second.manager.statuses())).toEqual(['done', 'done']);
    expect(second.persisted.size).toBe(0);
  });

  it('asks before the page closes only while the device does not have the files yet', async () => {
    const { manager } = setup({ postBatch: vi.fn<Send>(() => new Promise(() => undefined)) });
    expect(manager.wouldLose()).toBe(false);
    await manager.add(pick(files(3)), target);
    await pass();
    expect(manager.wouldLose()).toBe(false);
  });
});
