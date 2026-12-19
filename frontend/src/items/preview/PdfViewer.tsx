/**
 * @file PdfViewer.tsx
 * @description PDF viewer for the editor's legacy inline PDFs: the browser's own PDF viewer in an iframe, or a compact card that opens the file in a new tab.
 * Ported from planneer@a73f6b2:frontend/src/components/common/PdfDocumentViewer.tsx
 *
 * The full PDF preview (pages, search, thumbnails) is `viewers/PdfPagesViewer.tsx`; this stays the editor block's light viewer.
 * Used by: the embed block, for an inline PDF left by a page from before PDFs became embeds.
 */
import { ExternalLink, FileText, Minimize2 } from '@/items/icons/lucide';
import { formatBytes } from '@/lib/format';

export type PdfViewMode = 'inline' | 'modal';

interface PdfViewerProps {
  /** Resolved URL of the PDF. Null while it resolves or when it is not available. */
  url: string | null;
  /** Name shown in the viewer header. */
  name?: string;
  /** File size in bytes. */
  size?: number;
  viewMode?: PdfViewMode;
  /** Inline frame height in pixels. */
  inlineHeight?: number;
  /** Width over height of the inline frame, e.g. A4 portrait is 210/297. Wins over the height. */
  inlineAspectRatio?: number;
  /** Suppress the edit affordances. */
  readOnly?: boolean;
  /** Called to switch between the inline frame and the compact card. */
  onViewModeChange?: (mode: PdfViewMode) => void;
}

const buttonClass = 'rounded p-1.5 text-[var(--ink-2)] transition-colors hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

export function PdfViewer({ url, name, size, viewMode = 'inline', inlineHeight = 500, inlineAspectRatio, readOnly = false, onViewModeChange }: PdfViewerProps) {
  const canToggleView = !readOnly && Boolean(onViewModeChange);
  const title = name || 'PDF document';
  const sizeLabel = size ? formatBytes(size) : '';

  const openLink = url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" onClick={(event) => event.stopPropagation()} className={buttonClass} aria-label={`Open ${title} in a new tab`}>
      <ExternalLink className="h-4 w-4" aria-hidden="true" />
    </a>
  ) : null;

  if (viewMode === 'modal') {
    return (
      <div className="yoopta-plugin-card group flex items-center gap-3 rounded-lg border p-3 transition-colors">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-[#FBE7E4] dark:bg-[#C23B2E]/20">
          <FileText className="h-5 w-5 text-[#C23B2E]" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-[var(--ink)]">{title}</div>
          {sizeLabel ? <div className="text-xs text-[var(--ink-2)]">{sizeLabel}</div> : null}
        </div>
        <div className="flex items-center gap-1">
          {canToggleView ? (
            <button type="button" onClick={() => onViewModeChange?.('inline')} className={buttonClass} aria-label="Show the PDF inline">
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
          {openLink}
        </div>
      </div>
    );
  }

  return (
    <div className="yoopta-plugin-card overflow-hidden rounded-lg border">
      <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--paper-2)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="h-4 w-4 flex-shrink-0 text-[#C23B2E]" aria-hidden="true" />
          <span className="truncate text-sm font-medium text-[var(--ink)]">{title}</span>
          {sizeLabel ? <span className="flex-shrink-0 text-xs text-[var(--ink-2)]">({sizeLabel})</span> : null}
        </div>
        <div className="flex items-center gap-1">
          {canToggleView ? (
            <button type="button" onClick={() => onViewModeChange?.('modal')} className={buttonClass} aria-label="Show the PDF as a card">
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
          {openLink}
        </div>
      </div>

      <div className="relative w-full overflow-hidden bg-[var(--paper-2)]" style={inlineAspectRatio ? { aspectRatio: String(inlineAspectRatio) } : { height: inlineHeight }}>
        {url ? (
          <iframe src={url} className="absolute inset-0 h-full w-full border-0" title={title} />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-[var(--ink-2)]">The PDF is not available right now.</div>
        )}
      </div>
    </div>
  );
}
