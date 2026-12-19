/**
 * @file LinkedPreview.tsx
 * @description The preview of a linked file: the same viewers as Drive's Quick Look (images, video, audio, PDF, text, Markdown, sheets and more), in a dialog with Previous and Next through the listed files, Download and Copy into Drive. A linked file is not an item, so the viewers get a stand-in (items/linked) and read the bytes from the linked-folder endpoints.
 * Used by: the linked-folder view.
 */
import { useEffect, useMemo } from 'react';
import { Modal } from '@frameer/components';
import type { LinkedEntry } from '@/api/linkedApi';
import { linkedFileUrl } from '@/api/linkedApi';
import { Copy, Download } from '@/items/icons/lucide';
import { linkedFileItem } from '@/items/linked/linkedItem';
import { FileViewer } from '@/items/preview/FileViewer';
import { useLinkedToken } from '@/stores/linkedStore';
import { formatBytes } from '@/lib/format';

const PILL = 'inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line-2)] px-3 text-sm font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

interface PreviewProps {
  workspace: string;
  name: string;
  /** The files of the directory, in listed order, for Previous and Next. */
  files: readonly LinkedEntry[];
  current: LinkedEntry;
  onChange: (entry: LinkedEntry) => void;
  onClose: () => void;
  onCopy: (entry: LinkedEntry) => void;
}

export function LinkedPreview({ workspace, name, files, current, onChange, onClose, onCopy }: PreviewProps) {
  const token = useLinkedToken(workspace, name);
  const item = useMemo(() => linkedFileItem({ workspace, name }, current), [workspace, name, current]);
  const index = files.findIndex((f) => f.path === current.path);
  const previous = index > 0 ? files[index - 1] : undefined;
  const next = index >= 0 ? files[index + 1] : undefined;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (event.key === 'ArrowLeft' && previous) onChange(previous);
      if (event.key === 'ArrowRight' && next) onChange(next);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previous, next, onChange]);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={current.name}
      size="4xl"
      footer={
        <div className="flex w-full flex-wrap items-center gap-2">
          <span className="mr-auto text-[12.5px] text-[var(--ink-2)]">
            {formatBytes(current.size)} · Read-only
          </span>
          <button type="button" className={PILL} disabled={!previous} onClick={() => previous && onChange(previous)}>
            Previous
          </button>
          <button type="button" className={PILL} disabled={!next} onClick={() => next && onChange(next)}>
            Next
          </button>
          {token ? (
            <a className={PILL} href={linkedFileUrl(workspace, name, current.path, token, true)} download={current.name}>
              <Download className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
              Download
            </a>
          ) : null}
          <button type="button" className={PILL} onClick={() => onCopy(current)}>
            <Copy className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
            Copy into Drive
          </button>
        </div>
      }
    >
      <div data-testid="linked-preview" className="flex h-[min(70vh,720px)] min-h-[320px] flex-col overflow-hidden rounded-[var(--radius-list)]">
        <FileViewer key={item.id} item={item} mode="full" />
      </div>
    </Modal>
  );
}
