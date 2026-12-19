/**
 * @file NotSavedHint.tsx
 * @description "2 not saved": the items the server refused to create while the device was offline. The button opens a small
 * list with the server's reason for each item and its Retry and Discard actions, so nothing the user made is dropped silently.
 *
 * Used by: the stage hints, the docked bar on Home.
 */
import { useEffect, useRef, useState } from 'react';
import { syncEngine } from '@/sync/engine';
import { useSyncStore } from '@/stores/syncStore';

interface NotSavedHintProps {
  /** Which side of the button the list opens on: above for the status strip at the foot, below for the docked bar. */
  opens?: 'above' | 'below';
}

export function NotSavedHint({ opens = 'above' }: NotSavedHintProps) {
  const notSaved = useSyncStore((s) => s.notSaved);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onPointer = (event: MouseEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onPointer);
    };
  }, [open]);

  if (notSaved.length === 0) return null;
  return (
    <span ref={root} className="relative inline-flex items-center" data-testid="not-saved-hint">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((v) => !v)}
        className="rounded-full bg-[var(--coral-soft)] px-2.5 py-0.5 text-[12.5px] text-[var(--coral-ink)]"
      >
        {notSaved.length} not saved
      </button>
      {open ? (
        <div
          role="group"
          aria-label="Items that were not saved"
          className={`absolute left-0 z-30 w-[340px] rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] p-2 shadow-[var(--shadow-float)] ${opens === 'above' ? 'bottom-full mb-2' : 'top-full mt-2'}`}
        >
          <ul className="m-0 list-none p-0">
            {notSaved.map((item) => (
              <li key={item.id} className="flex flex-col gap-1 border-b border-[var(--line)] px-2 py-2 last:border-b-0" data-testid="not-saved-item">
                <span className="truncate text-[13.5px] font-medium text-[var(--ink)]">{item.name}</span>
                <span className="text-[12.5px] text-[var(--ink-2)]">{item.reason}</span>
                <span className="flex gap-2">
                  <button type="button" className="rounded-full bg-[var(--coral-strong)] px-3 py-1 text-[12.5px] text-white" onClick={() => void syncEngine.retryNotSaved(item.id)}>
                    Retry
                  </button>
                  <button type="button" className="rounded-full border border-[var(--line-2)] px-3 py-1 text-[12.5px] text-[var(--ink)]" onClick={() => void syncEngine.discardNotSaved(item.id)}>
                    Discard
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </span>
  );
}
