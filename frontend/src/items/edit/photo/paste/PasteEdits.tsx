/**
 * @file PasteEdits.tsx
 * @description "Paste edits" on a Photos selection: a dialog that chooses which parts of the copied edit to paste (crop off by default), and the progress pill of the background queue ("Pasting edits · 3 of 12", with Stop), which says how it went when it ends.
 * Used by: SelectionPill (the Photos variant).
 */
import { useState } from 'react';
import { Modal, ModalFooter } from '@frameer/components';
import { isEditableImage } from '@/api/imageEditApi';
import { usePhotoEditStore } from '@/stores/photoEditStore';
import { usePhotoPasteStore } from '@/stores/photoPasteStore';
import type { Item } from '../../../types';
import { DEFAULT_PASTE_GROUPS, PASTE_GROUP_LABELS, PASTE_GROUPS, type PasteGroup } from '../engine/recipe';

/** The photos of a selection the editor can write. */
function editablePhotos(items: readonly Item[]): Item[] {
  return items.filter((i) => isEditableImage(i.mime));
}

export function PasteEditsDialog({ items, onClose }: { items: readonly Item[]; onClose: () => void }) {
  const copied = usePhotoEditStore((s) => s.copied);
  const [groups, setGroups] = useState<Set<PasteGroup>>(() => new Set(DEFAULT_PASTE_GROUPS));
  const photos = editablePhotos(items);
  const paste = () => {
    if (!copied) return;
    usePhotoPasteStore.getState().start(
      photos.map((p) => ({ id: p.id, name: p.name })),
      copied,
      PASTE_GROUPS.filter((g) => groups.has(g)),
    );
    onClose();
  };
  const toggle = (g: PasteGroup) =>
    setGroups((s) => {
      const next = new Set(s);
      if (next.has(g)) next.delete(g);
      else next.add(g);
      return next;
    });
  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Paste edits"
      size="sm"
      footer={<ModalFooter onCancel={onClose} onSubmit={paste} submitLabel={`Paste to ${photos.length} ${photos.length === 1 ? 'photo' : 'photos'}`} submitDisabled={!copied || groups.size === 0 || photos.length === 0} />}
    >
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-2 text-sm text-[var(--ink-2)]">Each photo keeps the rest of its own edit. Every photo is saved as a new version.</legend>
        {PASTE_GROUPS.map((g) => (
          <label key={g} className="flex items-center gap-2.5 text-sm">
            <input type="checkbox" checked={groups.has(g)} onChange={() => toggle(g)} className="h-4 w-4 accent-[var(--coral)]" />
            {PASTE_GROUP_LABELS[g]}
          </label>
        ))}
      </fieldset>
      {photos.length < items.length ? <p className="mb-0 mt-3 text-xs text-[var(--ink-2)]">Videos and files the editor cannot open are left out.</p> : null}
    </Modal>
  );
}

/** The queue's progress, bottom left of the stage, while it runs and until dismissed. */
export function PasteProgressPill() {
  const { total, done, failed, running } = usePhotoPasteStore();
  if (total === 0) return null;
  const finished = !running;
  const text = finished
    ? failed.length
      ? `Pasted to ${done - failed.length} of ${total}. Not saved: ${failed.slice(0, 3).join(', ')}${failed.length > 3 ? '…' : ''}`
      : `Pasted edits to ${total} ${total === 1 ? 'photo' : 'photos'}`
    : `Pasting edits · ${Math.min(done + 1, total)} of ${total}`;
  return (
    <div role="status" className="fixed bottom-6 left-6 z-40 flex max-w-[min(420px,calc(100vw-48px))] items-center gap-3 rounded-full border border-[var(--line)] bg-[var(--paper)] py-2 pl-4 pr-2 text-[13px] shadow-[var(--shadow-pill)] max-md:bottom-[230px]">
      <span className="min-w-0 truncate">{text}</span>
      {!finished ? (
        <span aria-hidden="true" className="h-1.5 w-16 flex-none overflow-hidden rounded-full bg-[var(--paper-3)]">
          <span className="block h-full bg-[var(--coral)]" style={{ width: `${(done / total) * 100}%` }} />
        </span>
      ) : null}
      <button
        type="button"
        onClick={() => (finished ? usePhotoPasteStore.getState().dismiss() : usePhotoPasteStore.getState().cancel())}
        className="h-8 flex-none rounded-full px-3 text-[13px] text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      >
        {finished ? 'Close' : 'Stop'}
      </button>
    </div>
  );
}
