/**
 * @file session.test.ts
 * @description Tests the presence session and its shared registry against a fake transport and fake timers: join (only once the subscription is active), heartbeat, throttled pointer, leave on close and when hidden, own messages skipped, stale peers swept, one subscription per item.
 * Used by: vitest.
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PresenceMessage } from '@/api/itemsApi';
import { HEARTBEAT_MS, PresenceSession, SEND_INTERVAL_MS, type PresenceTransport } from './session';
import { PRESENCE_TTL_MS } from './table';
import { acquirePresence, resetPresenceForTests } from './usePresence';

interface Sent {
  item: string;
  body: Parameters<PresenceTransport['send']>[1];
}

/** A transport whose subscription is active at once, or (ready false) only when `becomeReady` is called. */
function fakeTransport(ready = true) {
  const sent: Sent[] = [];
  const pendingReady: Array<() => void> = [];
  const listeners = new Map<string, Set<(m: PresenceMessage) => void>>();
  const transport: PresenceTransport = {
    subscribe: (item, cb, onReady) => {
      const set = listeners.get(item) ?? new Set();
      set.add(cb);
      listeners.set(item, set);
      if (ready) onReady();
      else pendingReady.push(onReady);
      return () => set.delete(cb);
    },
    send: (item, body) => {
      sent.push({ item, body });
      return Promise.resolve();
    },
  };
  const deliver = (item: string, m: Partial<PresenceMessage> & { from: string }) =>
    listeners.get(item)?.forEach((cb) => cb({ user: 'u2', name: 'Mila', x: 0, y: 0, tool: '', state: null, leave: false, ...m }));
  const becomeReady = () => pendingReady.splice(0).forEach((fn) => fn());
  return { transport, sent, deliver, becomeReady, subscribers: (item: string) => listeners.get(item)?.size ?? 0 };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-20T10:00:00Z'));
});

afterEach(() => {
  resetPresenceForTests();
  vi.useRealTimers();
});

describe('PresenceSession', () => {
  it('announces at once when announcing starts, and repeats while it lasts', () => {
    const t = fakeTransport();
    const session = new PresenceSession('i1', t.transport, 'tab-a');
    session.open();
    session.setAnnouncing(true);
    expect(t.sent).toEqual([{ item: 'i1', body: { from: 'tab-a' } }]);
    vi.advanceTimersByTime(HEARTBEAT_MS * 2);
    expect(t.sent).toHaveLength(3);
  });

  it('announces only once the subscription is active, so the answers to the announcement are heard', () => {
    const t = fakeTransport(false);
    const session = new PresenceSession('i1', t.transport, 'tab-a');
    session.open();
    session.setAnnouncing(true);
    session.publish({ x: 1, y: 2, tool: 'selection' });
    expect(t.sent).toEqual([]);
    t.becomeReady();
    expect(t.sent).toEqual([{ item: 'i1', body: { from: 'tab-a', x: 1, y: 2, tool: 'selection' } }]);
    vi.advanceTimersByTime(HEARTBEAT_MS);
    expect(t.sent).toHaveLength(2);
  });

  it('does not announce a viewer that only watches', () => {
    const t = fakeTransport();
    const session = new PresenceSession('i1', t.transport, 'tab-a');
    session.open();
    session.publish({ x: 1, y: 2, tool: 'pointer' });
    vi.advanceTimersByTime(HEARTBEAT_MS * 3);
    expect(t.sent).toHaveLength(0);
  });

  it('sends the first pointer of an interval at once and only the latest at the end of it', () => {
    const t = fakeTransport();
    const session = new PresenceSession('i1', t.transport, 'tab-a');
    session.open();
    session.setAnnouncing(true);
    t.sent.length = 0;
    vi.advanceTimersByTime(SEND_INTERVAL_MS);
    session.publish({ x: 1, y: 1, tool: 'pointer' });
    session.publish({ x: 2, y: 2, tool: 'pointer' });
    session.publish({ x: 3, y: 3, tool: 'pointer' });
    expect(t.sent.map((s) => s.body.x)).toEqual([1]);
    vi.advanceTimersByTime(SEND_INTERVAL_MS);
    expect(t.sent.map((s) => s.body.x)).toEqual([1, 3]);
  });

  it('tells the others when announcing stops or the session closes', () => {
    const t = fakeTransport();
    const session = new PresenceSession('i1', t.transport, 'tab-a');
    session.open();
    session.setAnnouncing(true);
    session.close();
    expect(t.sent.at(-1)?.body).toEqual({ from: 'tab-a', leave: true });
    expect(t.subscribers('i1')).toBe(0);
  });

  it('leaves when the tab is hidden and announces again when it is shown', () => {
    const t = fakeTransport();
    const session = new PresenceSession('i1', t.transport, 'tab-a');
    session.open();
    session.setAnnouncing(true);
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(t.sent.at(-1)?.body).toEqual({ from: 'tab-a', leave: true });
    const count = t.sent.length;
    vi.advanceTimersByTime(HEARTBEAT_MS * 2);
    expect(t.sent).toHaveLength(count);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(t.sent).toHaveLength(count + 1);
    expect(t.sent.at(-1)?.body.leave).toBeUndefined();
    visibility.mockRestore();
    session.close();
  });

  it('lists the people from other tabs, skips its own messages, and drops the quiet and the departed', () => {
    const t = fakeTransport();
    const session = new PresenceSession('i1', t.transport, 'tab-a');
    session.open();
    const changes = vi.fn();
    session.subscribe(changes);
    t.deliver('i1', { from: 'tab-a', user: 'me', name: 'Me' });
    expect(session.getSnapshot().people).toEqual([]);
    t.deliver('i1', { from: 'tab-b', user: 'u2', name: 'Mila' });
    t.deliver('i1', { from: 'tab-c', user: 'u3', name: 'Leo' });
    expect(session.getSnapshot().people.map((p) => p.name)).toEqual(['Leo', 'Mila']);
    expect(changes).toHaveBeenCalledTimes(2);
    t.deliver('i1', { from: 'tab-c', leave: true });
    expect(session.getSnapshot().people.map((p) => p.name)).toEqual(['Mila']);
    vi.advanceTimersByTime(PRESENCE_TTL_MS + 3000);
    expect(session.getSnapshot().people).toEqual([]);
  });
});

describe('PresenceSession arrivals and departures', () => {
  it('answers a newcomer at once, but not a peer it already knows', () => {
    const t = fakeTransport();
    const session = new PresenceSession('i1', t.transport, 'tab-a');
    session.open();
    session.setAnnouncing(true);
    vi.advanceTimersByTime(SEND_INTERVAL_MS);
    t.sent.length = 0;
    t.deliver('i1', { from: 'tab-b' });
    expect(t.sent).toHaveLength(1);
    vi.advanceTimersByTime(SEND_INTERVAL_MS);
    t.deliver('i1', { from: 'tab-b' });
    expect(t.sent).toHaveLength(1);
  });

  it('does not answer a newcomer while only watching', () => {
    const t = fakeTransport();
    const session = new PresenceSession('i1', t.transport, 'tab-a');
    session.open();
    t.deliver('i1', { from: 'tab-b' });
    expect(t.sent).toHaveLength(0);
  });

  it('tells the others when the page goes away', () => {
    const t = fakeTransport();
    const session = new PresenceSession('i1', t.transport, 'tab-a');
    session.open();
    session.setAnnouncing(true);
    window.dispatchEvent(new Event('pagehide'));
    expect(t.sent.at(-1)?.body).toEqual({ from: 'tab-a', leave: true });
    session.close();
  });
});

describe('acquirePresence', () => {
  it('shares one subscription per item and leaves when the last holder releases', () => {
    const t = fakeTransport();
    const bar = acquirePresence('i1', t.transport, 'tab-a');
    const editor = acquirePresence('i1', t.transport, 'tab-a');
    expect(bar.session).toBe(editor.session);
    expect(t.subscribers('i1')).toBe(1);
    bar.announce(true);
    editor.announce(true);
    expect(t.sent).toHaveLength(1);
    bar.release();
    expect(t.sent.some((s) => s.body.leave)).toBe(false);
    editor.release();
    expect(t.sent.at(-1)?.body.leave).toBe(true);
    expect(t.subscribers('i1')).toBe(0);
  });

  it('a holder that only watches never announces', () => {
    const t = fakeTransport();
    const hold = acquirePresence('i2', t.transport, 'tab-a');
    hold.announce(false);
    hold.release();
    expect(t.sent).toHaveLength(0);
  });
});
