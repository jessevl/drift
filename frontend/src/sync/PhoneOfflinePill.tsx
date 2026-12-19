/**
 * @file PhoneOfflinePill.tsx
 * @description The phone's calm offline state: a small pill on the one floating material just under the stage header, "Offline" or "Offline · 3 changes waiting", that goes away on reconnect and says "Synced" for a moment when changes went out. The header's hollow dot alone was too small a cue. It is what the phone shows; the header's sync dot, in the same words (`syncHintText`), is what is read out.
 * Why in the chrome: it sits in the phone's floating chrome block under the header and the switches, so usePhoneChromeInset measures its 34 px and the 8 px gap above it with the rest of the chrome: `--stage-top` and `--stage-pin` include it while it shows and the list rests clear of it (as an overlay at `--stage-pin` it covered what sat under the bar, such as the Tasks view tabs). The list moves down once when it appears and back when it goes.
 * Used by: the app shell's phone stage.
 */
import { useEffect, useState } from 'react';
import { useSyncStore } from '@/stores/syncStore';
import { syncHintText } from './syncHintText';

type OfflineCue = { kind: 'offline'; pending: number } | { kind: 'synced' } | null;

/** How long "Synced" stays after changes went out. */
const SYNCED_MS = 2500;
/** A queue that has not emptied this long after reconnecting says "Synced" no more: the header's dot carries the state. */
const GIVE_UP_MS = 8000;

/** The cue to show: offline while offline; after reconnecting with changes that were waiting, "Synced" until the queue is empty and a moment more. Offline is read straight from the store; only "Synced" is state, set from the store's subscription (not in an effect body). */
function useOfflineCue(): OfflineCue {
  const isOnline = useSyncStore((s) => s.isOnline);
  const pending = useSyncStore((s) => s.pendingCount);
  const [synced, setSynced] = useState(false);

  useEffect(() => {
    let hadChanges = useSyncStore.getState().pendingCount > 0;
    let wasOffline = !useSyncStore.getState().isOnline;
    let hide: number | undefined;
    let giveUp: number | undefined;
    const settle = () => {
      wasOffline = false;
      hadChanges = false;
      window.clearTimeout(giveUp);
    };
    const unsubscribe = useSyncStore.subscribe((state) => {
      if (!state.isOnline) {
        wasOffline = true;
        window.clearTimeout(hide);
        setSynced(false);
        if (state.pendingCount > 0) hadChanges = true;
        return;
      }
      if (!wasOffline) return;
      if (!hadChanges) return settle();
      if (state.pendingCount > 0) {
        // Reconnected, the queue is still going out: stay quiet until it is empty.
        window.clearTimeout(giveUp);
        giveUp = window.setTimeout(settle, GIVE_UP_MS);
        return;
      }
      settle();
      setSynced(true);
      hide = window.setTimeout(() => setSynced(false), SYNCED_MS);
    });
    return () => {
      unsubscribe();
      window.clearTimeout(hide);
      window.clearTimeout(giveUp);
    };
  }, []);

  if (!isOnline) return { kind: 'offline', pending };
  return synced ? { kind: 'synced' } : null;
}

export function PhoneOfflinePill() {
  const cue = useOfflineCue();
  const text = cue ? (cue.kind === 'synced' ? 'Synced' : syncHintText('offline', cue.pending)) : '';
  return (
    // No live region of its own: the header's sync dot reads the same words out (one message, not two near-identical ones). The box has no height while empty; the pill brings its own 8 px gap.
    <div data-testid="phone-offline-cue" className="pointer-events-none flex justify-center">
      {cue ? (
        <span data-testid="phone-offline-pill" data-state={cue.kind} className="float-surface float-sheet mt-2 rounded-full px-3.5 py-1.5 text-sm font-medium text-[var(--ink-2)]">
          {text}
        </span>
      ) : null}
    </div>
  );
}
