/**
 * @file table.test.ts
 * @description Tests the presence table: own messages are ignored, peers move and leave, quiet peers drop, the people list shows one face per user.
 * Used by: vitest.
 */
import { describe, expect, it } from 'vitest';
import type { PresenceMessage } from '@/api/itemsApi';
import { applyPresence, dropStale, peopleOf, PRESENCE_TTL_MS, type Peer } from './table';

const message = (from: string, user: string, over: Partial<PresenceMessage> = {}): PresenceMessage => ({
  from, user, name: user, x: 1, y: 2, tool: 'pointer', state: null, leave: false, ...over,
});

describe('applyPresence', () => {
  it('ignores the messages of this tab', () => {
    expect(applyPresence(new Map(), message('mine', 'u1'), 'mine', 0).size).toBe(0);
  });

  it('adds a peer and moves it on the next message without touching the old table', () => {
    const first = applyPresence(new Map(), message('t1', 'u1', { x: 5 }), 'mine', 100);
    const second = applyPresence(first, message('t1', 'u1', { x: 9 }), 'mine', 200);
    expect(second.get('t1')).toMatchObject({ x: 9, y: 2, seenAt: 200 });
    expect(first.get('t1')?.x).toBe(5);
  });

  it('keeps the state payload of a peer', () => {
    const table = applyPresence(new Map(), message('t1', 'u1', { state: { anchor: 3, head: 5 } }), 'mine', 0);
    expect(table.get('t1')?.state).toEqual({ anchor: 3, head: 5 });
  });

  it('removes a peer that leaves, and ignores a leave from an unknown tab', () => {
    const joined = applyPresence(new Map(), message('t1', 'u1'), 'mine', 0);
    expect(applyPresence(joined, message('t1', 'u1', { leave: true }), 'mine', 1).size).toBe(0);
    expect(applyPresence(joined, message('t9', 'u9', { leave: true }), 'mine', 1).size).toBe(1);
  });
});

describe('dropStale', () => {
  it('keeps peers heard from recently and drops the rest', () => {
    let table = applyPresence(new Map(), message('t1', 'u1'), 'mine', 0);
    table = applyPresence(table, message('t2', 'u2'), 'mine', PRESENCE_TTL_MS);
    expect([...dropStale(table, PRESENCE_TTL_MS + 1).keys()]).toEqual(['t2']);
  });
});

describe('peopleOf', () => {
  it('shows one face per user, ordered by name', () => {
    let table: Map<string, Peer> = new Map();
    table = applyPresence(table, message('t1', 'u2', { name: 'Zoe' }), 'mine', 0);
    table = applyPresence(table, message('t2', 'u1', { name: 'Ann' }), 'mine', 0);
    table = applyPresence(table, message('t3', 'u1', { name: 'Ann' }), 'mine', 0);
    expect(peopleOf(table)).toEqual([
      { user: 'u1', name: 'Ann' },
      { user: 'u2', name: 'Zoe' },
    ]);
  });
});
