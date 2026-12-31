/**
 * @file uploadTestKit.ts
 * @description A fake server, network and device storage for the tests of the upload manager.
 * Used by: UploadManager.test.ts, UploadManager.failures.test.ts.
 */
import { vi } from 'vitest';
import type { KnownFile, KnownQuery } from '@/api/uploadBatch';
import type { TusRequest, UploadOutcome } from '@/api/uploadsApi';
import type { QueuedFile } from '@/sync/offlineDb';
import type { DriveFileEntry } from '@/sync/uploadQueue';
import type { Picked } from './collect';
import type { UploadDeps } from './uploadDeps';
import { UploadManager } from './UploadManager';

export const MB = 1024 * 1024;
/** vi.waitFor with room for a loaded machine: the default 1 s is a timing assumption, and these tests wait on state. */
export const settle = (check: () => void) => vi.waitFor(check, { timeout: 15_000 });
export const target = { workspace: 'w1', parent: 'root1' };

export function file(name: string, size = 10): File {
  return new File([new Uint8Array(size)], name);
}

/** A file of `size` bytes that does not allocate them. */
export function bigFile(name: string, size: number): File {
  const f = new File([''], name);
  Object.defineProperty(f, 'size', { value: size });
  return f;
}

export const pick = (files: File[], dir = ''): Picked => ({ files: files.map((f) => ({ file: f, dir })), dirs: dir ? [dir] : [] });

const row = (entry: DriveFileEntry): QueuedFile => ({ createdAt: 0, ...entry, kind: 'file', sha: '', attempts: 0 });

interface FakeTus {
  request: TusRequest;
  started: number;
  aborted: number;
  terminated: number;
}

export function setup(overrides: Partial<UploadDeps> = {}) {
  const tus: FakeTus[] = [];
  let online = true;
  const persisted = new Map<string, QueuedFile>();
  const deps = {
    folderReady: vi.fn(async () => true),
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
    persist: vi.fn(async (entry: DriveFileEntry) => void persisted.set(entry.id, row(entry))),
    unpersist: vi.fn(async (ids: readonly string[]) => ids.forEach((id) => persisted.delete(id))),
    listPersisted: vi.fn(async () => [...persisted.values()]),
    note: vi.fn(async (entries: readonly DriveFileEntry[]) => entries.forEach((entry) => persisted.set(entry.id, row(entry)))),
    amend: vi.fn(async () => undefined),
    room: async () => Infinity,
    known: vi.fn(async (_ws: string, _parent: string, files: readonly KnownQuery[]): Promise<KnownFile[]> => files.map(() => ({ state: 'new' }))),
    hash: vi.fn(async (f: File) => `hash of ${f.name}`),
    probe: vi.fn(async () => true),
    readable: vi.fn(async () => true),
    session: { owner: 'this-tab', adopted: () => null, othersBusy: () => false, save: vi.fn(), clear: vi.fn() },
    isOnline: () => online,
    ...overrides,
  } as UploadDeps;
  const manager = new UploadManager(deps);
  return { manager, deps, tus, persisted, setOnline: (value: boolean) => (online = value) };
}

const statuses = (m: UploadManager) => Object.values(m.statuses());
export const count = (m: UploadManager, status: string) => statuses(m).filter((s) => s === status).length;
