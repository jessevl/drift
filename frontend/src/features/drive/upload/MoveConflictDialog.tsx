/**
 * @file MoveConflictDialog.tsx
 * @description The dialog a move asks when the target folder has items of the same names: Keep both (the moved item becomes "Name (2)"), Replace (the existing item goes to the trash) or Skip. It asks name by name; "Apply to all" settles the rest at once. Closing it cancels the move.
 * Used by: UploadHost.
 */
import { useId, useState } from 'react';
import { Button, Modal } from '@frameer/components';
import { useMoveConflictStore, type MoveChoice } from '@/stores/moveConflictStore';

export function MoveConflictDialog() {
  const names = useMoveConflictStore((s) => s.names);
  const settle = useMoveConflictStore((s) => s.settle);
  const [given, setGiven] = useState<MoveChoice[]>([]);
  const [unchecked, setUnchecked] = useState(false);
  const checkbox = useId();
  if (!names) return null;

  const index = given.length;
  const current = names[index] ?? '';
  const remaining = names.length - index;
  const applyToAll = remaining > 1 && !unchecked;
  const choose = (choice: MoveChoice) => {
    const next = applyToAll ? [...given, ...Array.from({ length: remaining }, () => choice)] : [...given, choice];
    if (next.length >= names.length) {
      setGiven([]);
      setUnchecked(false);
      settle(next);
    } else setGiven(next);
  };
  const cancel = () => {
    setGiven([]);
    setUnchecked(false);
    settle(null);
  };

  return (
    <Modal isOpen onClose={cancel} title="This name is already taken" size="sm" mobileFullScreen={false}>
      <p className="m-0 text-[var(--ink)]">
        <strong className="break-words font-semibold">{current}</strong> already exists in that folder.
      </p>
      <p className="mt-2 text-sm text-[var(--ink-2)]">Keep both to move it as a copy-named item, or replace the existing one (it goes to the trash).</p>
      {remaining > 1 ? (
        <label htmlFor={checkbox} className="mt-4 flex cursor-pointer items-center gap-2 text-sm text-[var(--ink)]">
          <input id={checkbox} type="checkbox" className="h-4 w-4 accent-[var(--coral)]" checked={applyToAll} onChange={(e) => setUnchecked(!e.target.checked)} />
          Apply to all ({remaining})
        </label>
      ) : null}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => choose('skip')}>
          {applyToAll ? `Skip all ${remaining}` : 'Skip'}
        </Button>
        <Button variant="secondary" size="sm" onClick={() => choose('replace')}>
          {applyToAll ? `Replace all ${remaining}` : 'Replace'}
        </Button>
        <Button variant="primary" size="sm" onClick={() => choose('suffix')}>
          {applyToAll ? `Keep both for all ${remaining}` : 'Keep both'}
        </Button>
      </div>
    </Modal>
  );
}
