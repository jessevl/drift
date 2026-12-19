/**
 * @file useBuiltinLock.ts
 * @description The built-in editor's hold on a file: opening for edit takes the server's office lock, a 30-second heartbeat keeps it (and the "Editing" presence), closing the editor or leaving the page releases it, and a tab that dies lets it lapse on the server within two minutes. A file someone else holds (another person, or the same person in another window) or a desktop app has locked opens read-only with a notice; without a connection it opens read-only too, since nothing could be saved.
 *
 * Used by: BuiltinOfficeEditor.
 */
import { useEffect, useState } from 'react';
import { refreshOfficeLock, releaseOfficeLock, takeOfficeLock, type LockHeld } from '@/api/builtinOfficeApi';

/** The heartbeat; the server's lock lives two minutes without one. */
export const HEARTBEAT_MS = 30_000;

export type BuiltinLock = { status: 'pending' } | { status: 'edit'; lock: string } | { status: 'view'; notice: string };

/** The read-only notice for an answer that someone else holds the file. */
export function heldNotice(held: LockHeld): string {
  if (held.self) return 'Open read-only: you are editing it in another window';
  if (held.holder) return `Open read-only: ${held.holder} is editing`;
  return held.notice ?? 'Open read-only';
}

/**
 * Takes the lock for `itemId` while mounted. `lost` is set when the heartbeat finds that someone else holds the file
 * now (the lock lapsed while this device slept): this session's saves would be refused, so the editor says so.
 */
export function useBuiltinLock(itemId: string): { lock: BuiltinLock; lost: LockHeld | null } {
  const [lock, setLock] = useState<BuiltinLock>({ status: 'pending' });
  const [lost, setLost] = useState<LockHeld | null>(null);

  useEffect(() => {
    let alive = true;
    let held = '';
    let timer: number | undefined;
    const release = () => {
      if (held) void releaseOfficeLock(itemId, held).catch(() => undefined);
    };
    const beat = async () => {
      try {
        const answer = await refreshOfficeLock(itemId, held);
        if (alive) setLost('mode' in answer ? answer : null);
      } catch {
        // A missed beat is harmless: the lock lives two minutes, and the next beat takes it again if nobody else did.
      }
    };

    takeOfficeLock(itemId)
      .then((answer) => {
        if (!alive) {
          if (answer.mode === 'edit') void releaseOfficeLock(itemId, answer.lock).catch(() => undefined);
          return;
        }
        if (answer.mode !== 'edit') return setLock({ status: 'view', notice: heldNotice(answer) });
        held = answer.lock;
        setLock({ status: 'edit', lock: answer.lock });
        timer = window.setInterval(() => void beat(), HEARTBEAT_MS);
      })
      .catch(() => alive && setLock({ status: 'view', notice: 'Open read-only: no connection to save changes' }));

    // Leaving the page (closing the tab, reloading) releases at once instead of after two minutes. A page restored from
    // the back-forward cache takes the lock again with its next heartbeat when nobody else did.
    window.addEventListener('pagehide', release);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('pagehide', release);
      release();
    };
  }, [itemId]);

  return { lock, lost };
}
