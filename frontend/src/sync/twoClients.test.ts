/**
 * @file twoClients.test.ts
 * @description Two devices (each with its own IndexedDB and clock) against one fake server: concurrent edits to different fields of one
 * item, to different blocks of one page, to different whiteboard elements and to different task fields all survive on the
 * server and on both devices, whichever device reconnects first.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeServer } from '@/test-utils/fakeServer';
import { createClient, pageDoc, pageTexts, type TestClient } from '@/test-utils/syncHarness';

let server: FakeServer;
let a: TestClient;
let b: TestClient;

beforeEach(async () => {
  server = new FakeServer();
  a = await createClient(server);
  b = await createClient(server);
});

afterEach(() => {
  a.stop();
  b.stop();
  vi.restoreAllMocks();
});

const offline = (client: TestClient) => client.setOnline(false);
const online = (client: TestClient) => client.setOnline(true);
const pause = (ms = 3) => new Promise((resolve) => setTimeout(resolve, ms));

describe('different fields of one item', () => {
  beforeEach(async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'Plan.dpage' });
    await a.engine.load('w');
    await b.engine.load('w');
    b.engine.startRealtime();
    a.engine.startRealtime();
  });

  it('both survive when one device was offline', async () => {
    offline(a);
    await a.engine.recordItemChange('update', { id: 'p', workspace: 'w', color: 'red' }, { changedFields: ['color'] });
    await pause();
    await b.engine.recordItemChange('update', { id: 'p', workspace: 'w', name: 'Renamed.dpage' }, { changedFields: ['name'] });
    await b.engine.processQueue('w');
    expect(server.items.get('p')).toMatchObject({ name: 'Renamed.dpage', color: '' });

    online(a);
    await a.engine.load('w'); // what a reconnect does first
    await a.engine.processQueue('w');

    expect(server.items.get('p')).toMatchObject({ name: 'Renamed.dpage', color: 'red' });
    await vi.waitFor(async () => expect(await b.db.getLocalItem('p')).toMatchObject({ name: 'Renamed.dpage', color: 'red' }));
    expect(await a.db.getLocalItem('p')).toMatchObject({ name: 'Renamed.dpage', color: 'red', _syncStatus: 'synced' });
    expect(await a.db.getPendingCount('w')).toBe(0);
  });

  it('both survive when both devices were offline, whoever reconnects first', async () => {
    offline(a);
    offline(b);
    await a.engine.recordItemChange('update', { id: 'p', workspace: 'w', color: 'red' }, { changedFields: ['color'] });
    await pause();
    await b.engine.recordItemChange('update', { id: 'p', workspace: 'w', icon: 'star' }, { changedFields: ['icon'] });

    online(b);
    await b.engine.load('w');
    await b.engine.processQueue('w');
    online(a);
    await a.engine.load('w');
    await a.engine.processQueue('w');

    expect(server.items.get('p')).toMatchObject({ color: 'red', icon: 'star' });
    await vi.waitFor(async () => expect(await b.db.getLocalItem('p')).toMatchObject({ color: 'red', icon: 'star' }));
    expect(await a.db.getLocalItem('p')).toMatchObject({ color: 'red', icon: 'star' });
  });

  it('the later edit wins when both edit the same field', async () => {
    offline(a);
    await a.engine.recordItemChange('update', { id: 'p', workspace: 'w', color: 'red' }, { changedFields: ['color'] });
    await pause();
    await b.engine.recordItemChange('update', { id: 'p', workspace: 'w', color: 'blue' }, { changedFields: ['color'] });
    await b.engine.processQueue('w');

    online(a);
    await a.engine.load('w');
    await a.engine.processQueue('w');

    // b edited later, so its color stands.
    expect(server.items.get('p')?.color).toBe('blue');
    expect((await a.db.getLocalItem('p'))?.color).toBe('blue');
  });
});

describe('different blocks of one page', () => {
  const original = pageDoc({ b1: 'one', b2: 'two', b3: 'three' });

  beforeEach(async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'Plan.dpage', doc: JSON.parse(original) });
    await a.engine.load('w');
    await b.engine.load('w');
    await a.engine.ensureDoc('p');
    await b.engine.ensureDoc('p');
    a.engine.startRealtime();
    b.engine.startRealtime();
  });

  it('both survive when one device edits offline and the other online', async () => {
    offline(a);
    await a.engine.recordItemChange('update', { id: 'p', workspace: 'w' }, { changedFields: ['doc'], doc: pageDoc({ b1: 'one from A', b2: 'two', b3: 'three' }) });
    await pause();
    await b.engine.recordItemChange('update', { id: 'p', workspace: 'w' }, { changedFields: ['doc'], doc: pageDoc({ b1: 'one', b2: 'two from B', b3: 'three' }) });
    await b.engine.processQueue('w');
    expect(pageTexts(server.items.get('p')?.doc)).toEqual({ b1: 'one', b2: 'two from B', b3: 'three' });

    online(a);
    await a.engine.load('w');
    await a.engine.processQueue('w');

    const expected = { b1: 'one from A', b2: 'two from B', b3: 'three' };
    expect(pageTexts(server.items.get('p')?.doc)).toEqual(expected);
    expect(pageTexts((await a.db.getLocalDoc('p'))?.doc)).toEqual(expected);
    await vi.waitFor(async () => expect(pageTexts((await b.db.getLocalDoc('p'))?.doc)).toEqual(expected));
    expect(await a.db.getPendingCount('w')).toBe(0);
  });

  it("merges at once when the other device's change lands between the freshness check and the push", async () => {
    const fetchItem = server.itemsApi.fetchItem;
    // B's edit reaches the server right after A has checked that nothing changed, and before A's patch.
    vi.spyOn(server.itemsApi, 'fetchItem').mockImplementationOnce(async (id) => {
      const checked = await fetchItem(id);
      await b.engine.recordItemChange('update', { id: 'p', workspace: 'w' }, { changedFields: ['doc'], doc: pageDoc({ b1: 'one', b2: 'two from B', b3: 'three' }) });
      await b.engine.processQueue('w');
      return checked;
    });
    const patchPage = vi.spyOn(server.itemsApi, 'patchPage');
    await a.engine.recordItemChange('update', { id: 'p', workspace: 'w' }, { changedFields: ['doc'], doc: pageDoc({ b1: 'one from A', b2: 'two', b3: 'three' }) });
    await a.engine.processQueue('w');

    const expected = { b1: 'one from A', b2: 'two from B', b3: 'three' };
    expect(pageTexts(server.items.get('p')?.doc)).toEqual(expected);
    expect(pageTexts((await a.db.getLocalDoc('p'))?.doc)).toEqual(expected);
    expect(await a.db.getPendingCount('w')).toBe(0);
    // B's patch, A's refused patch (stale base), A's patch again on the merged document.
    expect(patchPage).toHaveBeenCalledTimes(3);
  });

  it('sends the version it last saw with every document patch', async () => {
    const patchPage = vi.spyOn(server.itemsApi, 'patchPage');
    await a.engine.recordItemChange('update', { id: 'p', workspace: 'w' }, { changedFields: ['doc'], doc: pageDoc({ b1: 'one from A', b2: 'two', b3: 'three' }) });
    await a.engine.processQueue('w');

    const sent = patchPage.mock.calls[0]?.[1] as { base?: number } | undefined;
    expect(sent?.base).toBeGreaterThan(0);
  });

  it('both survive when both edit offline and reconnect one after the other', async () => {
    offline(a);
    offline(b);
    await a.engine.recordItemChange('update', { id: 'p', workspace: 'w' }, { changedFields: ['doc'], doc: pageDoc({ b1: 'one from A', b2: 'two', b3: 'three' }) });
    await b.engine.recordItemChange('update', { id: 'p', workspace: 'w' }, { changedFields: ['doc'], doc: pageDoc({ b1: 'one', b2: 'two', b3: 'three from B' }) });

    online(a);
    await a.engine.processQueue('w');
    online(b);
    await b.engine.load('w');
    await b.engine.processQueue('w');

    const expected = { b1: 'one from A', b2: 'two', b3: 'three from B' };
    expect(pageTexts(server.items.get('p')?.doc)).toEqual(expected);
    expect(pageTexts((await b.db.getLocalDoc('p'))?.doc)).toEqual(expected);
    await vi.waitFor(async () => expect(pageTexts((await a.db.getLocalDoc('p'))?.doc)).toEqual(expected));
  });

  it('a block deleted on one device and another block edited on the other both take effect', async () => {
    offline(a);
    await a.engine.recordItemChange('update', { id: 'p', workspace: 'w' }, { changedFields: ['doc'], doc: pageDoc({ b1: 'one', b2: 'two' }) }); // b3 deleted
    await pause();
    await b.engine.recordItemChange('update', { id: 'p', workspace: 'w' }, { changedFields: ['doc'], doc: pageDoc({ b1: 'one edited by B', b2: 'two', b3: 'three' }) });
    await b.engine.processQueue('w');

    online(a);
    await a.engine.load('w');
    await a.engine.processQueue('w');

    expect(pageTexts(server.items.get('p')?.doc)).toEqual({ b1: 'one edited by B', b2: 'two' });
    await vi.waitFor(async () => expect(pageTexts((await b.db.getLocalDoc('p'))?.doc)).toEqual({ b1: 'one edited by B', b2: 'two' }));
  });
});

describe('whiteboards, bases and tasks', () => {
  it('keeps elements drawn on both devices', async () => {
    const element = (id: string) => ({ id, type: 'rectangle', version: 1, versionNonce: 1 });
    const board = (...ids: string[]) => JSON.stringify({ elements: Object.fromEntries(ids.map((id) => [id, element(id)])), appState: {}, files: {} });
    server.seed({ id: 'wb', workspace: 'w', type: 'whiteboard', name: 'B.dboard', doc: JSON.parse(board('base')) });
    await a.engine.load('w');
    await b.engine.load('w');
    await a.engine.ensureDoc('wb');
    await b.engine.ensureDoc('wb');
    a.engine.startRealtime();
    b.engine.startRealtime();

    offline(a);
    await a.engine.recordItemChange('update', { id: 'wb', workspace: 'w' }, { changedFields: ['doc'], doc: board('base', 'fromA') });
    await b.engine.recordItemChange('update', { id: 'wb', workspace: 'w' }, { changedFields: ['doc'], doc: board('base', 'fromB') });
    await b.engine.processQueue('w');

    online(a);
    await a.engine.load('w');
    await a.engine.processQueue('w');

    const keys = (doc: unknown) => Object.keys((typeof doc === 'string' ? JSON.parse(doc) : doc).elements).sort();
    expect(keys(server.items.get('wb')?.doc)).toEqual(['base', 'fromA', 'fromB']);
    expect(keys((await a.db.getLocalDoc('wb'))?.doc)).toEqual(['base', 'fromA', 'fromB']);
    await vi.waitFor(async () => expect(keys((await b.db.getLocalDoc('wb'))?.doc)).toEqual(['base', 'fromA', 'fromB']));
  });

  it('keeps a view edited on one device and a field renamed on the other, and replays an offline edit', async () => {
    const doc = (fieldName: string, viewName: string) =>
      JSON.stringify({
        version: 1,
        primaryField: 'f_a',
        fields: { f_a: { id: 'f_a', name: fieldName, type: 'text', config: {} } },
        fieldOrder: ['f_a'],
        views: { v_1: { id: 'v_1', name: viewName, type: 'grid' } },
        viewOrder: ['v_1'],
        autoSeq: 1,
      });
    server.seed({ id: 'bs', workspace: 'w', type: 'base', name: 'B.dbase', doc: JSON.parse(doc('Name', 'Grid')) });
    await a.engine.load('w');
    await b.engine.load('w');
    await a.engine.ensureDoc('bs');
    await b.engine.ensureDoc('bs');
    a.engine.startRealtime();
    b.engine.startRealtime();

    offline(a);
    await a.engine.recordItemChange('update', { id: 'bs', workspace: 'w' }, { changedFields: ['doc'], doc: doc('Title', 'Grid') });
    await b.engine.recordItemChange('update', { id: 'bs', workspace: 'w' }, { changedFields: ['doc'], doc: doc('Name', 'Table') });
    await b.engine.processQueue('w');
    expect(server.calls.filter((c) => c.startsWith('patchBaseDoc'))).toHaveLength(1);

    online(a);
    await a.engine.load('w');
    await a.engine.processQueue('w');

    const names = (value: unknown) => {
      const parsed = (typeof value === 'string' ? JSON.parse(value) : value) as { fields: { f_a: { name: string } }; views: { v_1: { name: string } } };
      return [parsed.fields.f_a.name, parsed.views.v_1.name];
    };
    expect(names(server.items.get('bs')?.doc)).toEqual(['Title', 'Table']);
    expect(names((await a.db.getLocalDoc('bs'))?.doc)).toEqual(['Title', 'Table']);
    await vi.waitFor(async () => expect(names((await b.db.getLocalDoc('bs'))?.doc)).toEqual(['Title', 'Table']));
  });

  it('keeps a completion from one device and a rename from the other', async () => {
    server.seed({ id: 'list', workspace: 'w', type: 'tasks', name: 'L.dtasks' });
    const task = server.seedTask({ id: 't1', workspace: 'w', list: 'list', title: 'Write' });
    await a.engine.load('w');
    await b.engine.load('w');
    b.engine.startRealtime();

    offline(a);
    await a.engine.recordTaskChange('update', { ...task, completed: true }, ['completed']);
    await pause();
    await b.engine.recordTaskChange('update', { ...task, title: 'Write more' }, ['title']);
    await b.engine.processQueue('w');

    online(a);
    await a.engine.load('w');
    await a.engine.processQueue('w');

    expect(server.tasks.get('t1')).toMatchObject({ title: 'Write more', completed: true });
    expect(await a.db.getLocalTask('t1')).toMatchObject({ title: 'Write more', completed: true });
    await vi.waitFor(async () => expect(await b.db.getLocalTask('t1')).toMatchObject({ title: 'Write more', completed: true }));
  });
});
