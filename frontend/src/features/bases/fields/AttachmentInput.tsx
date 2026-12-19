/**
 * @file AttachmentInput.tsx
 * @description The editor of an attachment cell: the files it holds with a remove button each, and a file picker. A picked file goes through the asset upload queue (content-addressed, so the same bytes are stored once); the cell is written once the upload finished, so the server finds the blob when it derives the base's assets.
 * Used by: the field input (expand panel) and the form view, which caps the file size.
 */
import { useRef, useState } from 'react';
import { Paperclip, X } from '@/items/icons/lucide';
import { toastError } from '@frameer/components';
import { ASSET_PREFIX, addAsset, processUploadQueue } from '@/sync/uploadQueue';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import type { CellValue } from '@/items/bases/types';

interface FileRef {
  blob: string;
  name: string;
  size: number;
  mime: string;
}

function filesOf(value: CellValue): FileRef[] {
  return Array.isArray(value) ? value.filter((f): f is FileRef => typeof f === 'object' && f !== null && typeof (f as FileRef).blob === 'string') : [];
}

/** `maxBytes` refuses larger files before they upload (a form's cap; the server checks it again). */
export function AttachmentInput({ label, value, onChange, maxBytes }: { label: string; value: CellValue; onChange: (value: CellValue) => void; maxBytes?: number }) {
  const files = filesOf(value);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const pick = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const tooBig = maxBytes ? Array.from(list).find((f) => f.size > maxBytes) : undefined;
    if (tooBig && maxBytes) {
      toastError(`${tooBig.name} is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`);
      if (input.current) input.current.value = '';
      return;
    }
    setBusy(true);
    try {
      const added: FileRef[] = [];
      for (const file of Array.from(list)) {
        const ref = await addAsset(file);
        added.push({ blob: ref.slice(ASSET_PREFIX.length), name: file.name, size: file.size, mime: file.type });
      }
      const workspace = useWorkspaceStore.getState().currentWorkspaceId;
      if (workspace && navigator.onLine) await processUploadQueue(workspace);
      onChange([...files, ...added]);
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'The file could not be added');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <ul className="flex flex-col gap-1">
        {files.map((f) => (
          <li key={f.blob} className="flex items-center gap-2 rounded-md border border-[var(--line)] px-2 py-1 text-[13px] text-[var(--ink)]">
            <Paperclip className="h-3.5 w-3.5 flex-shrink-0 text-[var(--ink-2)]" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{f.name}</span>
            <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((x) => x.blob !== f.blob).length > 0 ? files.filter((x) => x.blob !== f.blob) : null)} className="flex h-5 w-5 items-center justify-center rounded hover:bg-[var(--hover)]">
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <label className="flex h-8 w-fit cursor-pointer items-center gap-1.5 rounded-md border border-[var(--line-2)] px-2.5 text-[13px] text-[var(--ink)] focus-within:ring-2 focus-within:ring-[var(--focus-ring)] hover:bg-[var(--hover)]">
        <Paperclip className="h-4 w-4" aria-hidden="true" />
        {busy ? 'Uploading…' : 'Add file'}
        <input ref={input} type="file" multiple aria-label={`${label}: add files`} className="sr-only" disabled={busy} onChange={(e) => void pick(e.target.files)} />
      </label>
    </div>
  );
}
