/**
 * @file ConflictDialog.tsx
 * @description The dialog that asks what to do when an uploaded file's name is taken: keep both (the new file becomes "Name (2)"), replace (the file gets a new version), or skip. "Apply to all" settles every other conflict of the upload, including those that have not come up yet.
 *
 * Closing the dialog without choosing leaves the question in the tray, where each file has the same three links.
 * Used by: the app shell.
 */
import { useId, useMemo, useState } from 'react';
import { Button, Modal } from '@frameer/components';
import { useUploadStore, type UploadTask } from '@/stores/uploadStore';
import { firstConflict } from '@/stores/selectors/uploads';
import { uploadManager } from './UploadManager';

export function ConflictDialog() {
  const tasksById = useUploadStore((s) => s.tasks);
  const order = useUploadStore((s) => s.order);
  // The conflicts the user closed the dialog on; a conflict that arrives later asks again.
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  // Off only when the person unchecks it: with several files waiting, one answer for all is what they want nearly always. The buttons then say how many files they act on, so Replace is never a blind overwrite of hundreds.
  const [unchecked, setUnchecked] = useState(false);
  const checkbox = useId();

  const conflicts = useMemo(() => order.map((id) => tasksById[id]).filter((t): t is UploadTask => t?.status === 'conflict').sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), [order, tasksById]);
  const current = firstConflict(conflicts);

  if (!current) return null;
  const more = conflicts.length - 1;
  const applyToAll = more > 0 && !unchecked;
  const choose = (choice: 'suffix' | 'replace' | 'skip') => {
    uploadManager.resolveConflict(current.id, choice, applyToAll);
  };

  return (
    <Modal isOpen={!dismissed.has(current.id)} onClose={() => setDismissed(new Set(conflicts.map((t) => t.id)))} title="This name is already taken" size="sm" mobileFullScreen={false}>
      <p className="m-0 text-[var(--ink)]">
        <strong className="break-words font-semibold">{current.name}</strong> already exists in this folder.
      </p>
      <p className="mt-2 text-sm text-[var(--ink-2)]">Keep both to save the new file as a copy, or replace the existing file with a new version of it.</p>
      {more > 0 ? (
        <label htmlFor={checkbox} className="mt-4 flex cursor-pointer items-center gap-2 text-sm text-[var(--ink)]">
          <input id={checkbox} type="checkbox" className="h-4 w-4 accent-[var(--coral)]" checked={applyToAll} onChange={(e) => setUnchecked(!e.target.checked)} />
          Apply to all ({conflicts.length})
        </label>
      ) : null}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => choose('skip')}>
          {applyToAll ? `Skip all ${conflicts.length}` : 'Skip'}
        </Button>
        <Button variant="secondary" size="sm" onClick={() => choose('replace')}>
          {applyToAll ? `Replace all ${conflicts.length}` : 'Replace'}
        </Button>
        <Button variant="primary" size="sm" onClick={() => choose('suffix')}>
          {applyToAll ? `Keep both for all ${conflicts.length}` : 'Keep both'}
        </Button>
      </div>
    </Modal>
  );
}
