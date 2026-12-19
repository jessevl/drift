/**
 * @file syncHarness.ts
 * @description Builds isolated sync clients for tests: each client gets its own copy of the sync modules, its own in-memory IndexedDB
 * and its own clock node, all talking to one FakeServer. Two clients in one test are two devices.
 * Used by: the sync engine tests.
 */
import { IDBFactory } from 'fake-indexeddb';
import { vi } from 'vitest';
import type { FakeServer } from './fakeServer';

type EngineModule = typeof import('@/sync/engine');
type DbModule = typeof import('@/sync/offlineDb');
type UploadModule = typeof import('@/sync/uploadQueue');

export interface TestClient {
  engine: InstanceType<EngineModule['SyncEngine']>;
  db: DbModule;
  uploads: UploadModule;
  /** Switches the engine's idea of the connection; the server's `online` flag is separate. */
  setOnline: (online: boolean) => void;
  events: Array<{ type: string; data?: unknown }>;
  stop: () => void;
}

let clientCount = 0;

/**
 * A new device. Call before using the modules it returns; `vi.resetModules()` runs here, so modules imported earlier belong
 * to another device.
 */
export async function createClient(server: FakeServer, options: { workspace?: string } = {}): Promise<TestClient> {
  clientCount += 1;
  // The engine logs in development builds, which is what tests run as; keep the test output readable.
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.resetModules();
  vi.doMock('@/api/itemsApi', () => server.itemsApi);
  vi.doMock('@/api/taskRecordsApi', () => server.tasksApi);
  // Dexie is an external dependency that `resetModules` does not reload, and it takes the factory when a database is constructed.
  const factory = new IDBFactory();
  globalThis.indexedDB = factory;
  const { default: Dexie } = await import('dexie');
  Dexie.dependencies.indexedDB = factory;
  localStorage.setItem('drift_node_id', `node${clientCount}`);

  const engineModule = await import('@/sync/engine');
  const db = await import('@/sync/offlineDb');
  await db.offlineDb.open();
  const uploads = await import('@/sync/uploadQueue');
  // Create this device's clock now, before the next client changes the node id in localStorage.
  (await import('@/sync/crdt')).getHLC();
  const engine = new engineModule.SyncEngine();
  engine.setWorkspace(options.workspace ?? 'w');

  const events: TestClient['events'] = [];
  engine.subscribe((event) => events.push(event));

  return {
    engine,
    db,
    uploads,
    events,
    setOnline: (online) => {
      (engine as unknown as { isOnline: boolean }).isOnline = online;
    },
    stop: () => engine.destroy(),
  };
}

/** A complete item with defaults, for creating items through the engine. */
export function newItem(
  id: string,
  type: 'folder' | 'page' | 'tasks' | 'whiteboard',
  name: string,
  overrides: Record<string, unknown> = {},
): import('@/items/types').Item {
  const now = new Date().toISOString();
  return {
    id, workspace: 'w', created: now, updated: now, createdBy: 'u', updatedBy: 'u', lastEditedBy: 'u', type, parent: '', name, path: '/', order: 0, icon: '', color: '',
    cover: null, tags: null, excerpt: '', index: '', size: 0, mime: '', currentVersion: '', meta: null, takenAt: '', thumbHash: '', thumbs: null,
    url: '', nativeCount: 0, lazyCount: 0, childCount: 0, deleted: '', hidden: false, system: '', dailyNoteDate: '', viewSettings: null, ...overrides,
  };
}

/** A page document with one paragraph per entry; the order follows the entries. */
export function pageDoc(blocks: Record<string, string>): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(blocks).map(([id, text], order) => [
        id,
        { id, type: 'Paragraph', meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: 'paragraph', children: [{ text }] }] },
      ]),
    ),
  );
}

/** The texts of a page document's blocks, by block id. */
export function pageTexts(doc: unknown): Record<string, string> {
  const blocks = (typeof doc === 'string' ? JSON.parse(doc) : doc) as Record<string, { value: Array<{ children: Array<{ text: string }> }> }>;
  return Object.fromEntries(Object.entries(blocks).map(([id, block]) => [id, block.value[0]?.children[0]?.text ?? '']));
}
