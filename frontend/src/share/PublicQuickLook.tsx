/**
 * @file PublicQuickLook.tsx
 * @description Quick Look for the public page: a full-window preview of a shared file over the listing, with the file's name, Download (when the link allows it), the left and right arrows through the files of the folder, and Escape to close.
 * Used by: the share page.
 */
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, X } from '@/items/icons/lucide';
import { hasBlob } from '@/items/registry';
import { ItemName } from '@/items/ui/ItemName';
import { formatBytes } from '@/lib/format';
import { PublicFileViewer } from './PublicFileViewer';
import { urls, type PublicItem } from './publicApi';

interface Props {
  token: string;
  /** The file to show first, and the rows of its folder to step through (files only are visited). */
  start: PublicItem;
  siblings: PublicItem[];
  allowDownload: boolean;
  onClose: () => void;
}

const ROUND = 'flex h-[46px] w-[46px] flex-none items-center justify-center rounded-full border border-[var(--line-2)] bg-[var(--paper)] text-[var(--ink-2)] shadow-[var(--shadow-pill)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-40';

export function PublicQuickLook({ token, start, siblings, allowDownload, onClose }: Props) {
  const files = siblings.filter((item) => hasBlob(item.type));
  const [index, setIndex] = useState(Math.max(0, files.findIndex((item) => item.id === start.id)));
  const item = files[index] ?? start;
  const closeRef = useRef<HTMLButtonElement>(null);

  const step = (delta: number) => setIndex((current) => Math.min(Math.max(current + delta, 0), files.length - 1));

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowLeft') step(-1);
      else if (event.key === 'ArrowRight') step(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // `step` only reads the length of the list, which does not change while Quick Look is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onClose]);

  return (
    <div role="dialog" aria-modal="true" aria-label={`Preview of ${item.name}`} data-testid="public-quicklook" className="fixed inset-0 z-50 flex flex-col gap-3 bg-[var(--canvas)] p-3">
      <div className="flex items-center gap-3">
        <div className="flex h-[46px] min-w-0 flex-1 items-center gap-3 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-4 shadow-[var(--shadow-pill)]">
          <p data-testid="public-quicklook-title" className="min-w-0 truncate text-[15px] font-semibold text-[var(--ink)]">
            <ItemName name={item.name} type={item.type} context="drive" />
          </p>
          <p className="flex-none text-[12px] text-[var(--ink-2)]">{item.size > 0 ? formatBytes(item.size) : ''}</p>
        </div>
        {allowDownload ? (
          <a href={urls.download(token, item.id)} download aria-label="Download" title="Download" className={ROUND}>
            <Download className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
          </a>
        ) : null}
        <button ref={closeRef} type="button" aria-label="Close preview" onClick={onClose} className={ROUND}>
          <X className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
        </button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--paper)]">
        <PublicFileViewer key={item.id} token={token} item={item} allowDownload={allowDownload} />
        {files.length > 1 ? (
          <>
            <button type="button" aria-label="Previous file" disabled={index === 0} onClick={() => step(-1)} className={`${ROUND} absolute left-3 top-1/2 -translate-y-1/2`}>
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <button type="button" aria-label="Next file" disabled={index === files.length - 1} onClick={() => step(1)} className={`${ROUND} absolute right-3 top-1/2 -translate-y-1/2`}>
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}
