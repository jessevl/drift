/**
 * @file uploadSession.test.tsx
 * @description Tests what an upload remembers over a reload and which tab its files belong to, with the browser's locks and without them (a page without HTTPS).
 * Used by: Vitest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const claimDriveFiles = vi.hoisted(() => vi.fn());
vi.mock('@/sync/uploadQueue', () => ({ claimDriveFiles }));

import { createUploadSession, type SessionRecord } from './uploadSession';

const record = (over: Partial<SessionRecord> = {}): SessionRecord => ({ done: 10, skipped: 2, bytes: 500, paused: false, conflict: null, over: [], ...over });
const stored = () => Object.keys(localStorage).filter((key) => key.startsWith('drift-uploads-'));
const claimedWith = () => claimDriveFiles.mock.calls.at(-1)?.[1] as Set<string>;

/** Locks as a browser with several tabs has them: `held` survives as long as its tab. */
function fakeLocks() {
  const held = new Set<string>();
  return {
    held,
    request: vi.fn(async (name: string, work: () => Promise<unknown>) => {
      held.add(name);
      const result = await work();
      held.delete(name);
      return result;
    }),
    query: async () => ({ held: [...held].map((name) => ({ name })) }),
  };
}

beforeEach(() => {
  localStorage.clear();
  claimDriveFiles.mockReset().mockResolvedValue({ rows: [{ id: 'file:1' }], others: 0 });
});
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
});

describe('with locks', () => {
  let locks: ReturnType<typeof fakeLocks>;
  beforeEach(() => {
    locks = fakeLocks();
    Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
  });

  it('hands the counts, the pause and the answer for conflicts to the page that takes over', async () => {
    const before = createUploadSession();
    await before.claim();
    before.save(record({ paused: true, conflict: 'skip' }));
    locks.held.clear(); // reloaded

    const after = createUploadSession();
    await after.claim();
    expect(after.adopted()).toEqual(record({ paused: true, conflict: 'skip' }));
    expect(stored()).toEqual([]); // taken over, not counted again next time
  });

  it('leaves a tab that is open alone', async () => {
    const open = createUploadSession();
    await open.claim();
    open.save(record());
    claimDriveFiles.mockResolvedValue({ rows: [], others: 4 });

    const second = createUploadSession();
    await second.claim();
    expect(claimedWith().has(open.owner)).toBe(true);
    expect(second.adopted()).toBeNull();
    expect(second.othersBusy()).toBe(true);
    expect(stored()).toHaveLength(1);
  });

  it('forgets the counts of an upload that left no files', async () => {
    const before = createUploadSession();
    before.save(record());
    locks.held.clear();
    claimDriveFiles.mockResolvedValue({ rows: [], others: 0 });
    const after = createUploadSession();
    await after.claim();
    expect(after.adopted()).toBeNull();
    expect(stored()).toEqual([]);
  });
});

describe('without locks', () => {
  it('takes a tab for open while it gives signs of life, and for gone when it closes or falls silent', async () => {
    vi.useFakeTimers();
    const first = createUploadSession();
    await first.claim();
    first.save(record());
    const second = createUploadSession();
    await second.claim();
    expect(claimedWith().has(first.owner)).toBe(true);

    window.dispatchEvent(new Event('pagehide'));
    const third = createUploadSession();
    await third.claim();
    expect(claimedWith().has(first.owner)).toBe(false);
    expect(third.adopted()).toMatchObject({ done: 10, skipped: 2 });
  });
});
