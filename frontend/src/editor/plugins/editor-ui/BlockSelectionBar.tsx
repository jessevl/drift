/**
 * @file BlockSelectionBar.tsx
 * @description The bar of a phone's block selection (Select blocks), whichever editor holds the selection: "N selected", All
 * (select every block), Copy (the blocks as HTML and plain text; "Copied" for 1.6 s), the AI pill the editor passes, and X (clear).
 * It floats above the editor's add button. A press on it never reaches the page (the page would end the selection before a button's
 * click lands).
 * Used by: page-editor's PhoneBlockSelection.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { CheckCheck, Copy, ListChecks, X } from '@/items/icons/lucide';
import { BLOCK_SELECTION_UI } from './blockSelectionCopy';

/** How long the "Copied" confirmation stays up. */
const COPIED_FEEDBACK_MS = 1600;
interface Props {
  count: number;
  allSelected: boolean;
  onSelectAll: () => void;
  /** Copies the selected blocks; resolves to whether it worked. */
  onCopy: () => Promise<boolean>;
  onClear: () => void;
  /** The AI pill (SelectionAiButton), when the editor offers one. */
  ai?: ReactNode;
}

export function BlockSelectionBar({ count, allSelected, onSelectAll, onCopy, onClear, ai }: Props) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () => {
    void onCopy().then((done) => {
      if (done) setCopied(true);
    });
  };
  return (
    <div
      {...{ [BLOCK_SELECTION_UI]: true }}
      role="toolbar"
      aria-label="Block selection"
      // The page clears the block selection on a press that reaches it, which would unmount this bar before a button's click could land.
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      className="fixed left-1/2 z-[160] flex w-max max-w-[calc(100vw-16px)] -translate-x-1/2 items-center gap-1 rounded-full border border-[var(--color-border-default)] bg-[var(--color-surface-base)]/95 px-2 py-1.5 shadow-lg backdrop-blur-xl"
      // Sits above the editor FAB, which keeps the bottom slot.
      style={{ bottom: 'calc(max(1rem, env(safe-area-inset-bottom)) + 4.5rem)' }}
    >
      <span className="whitespace-nowrap px-2 text-xs font-medium tabular-nums text-[var(--color-text-secondary)]">{count} selected</span>
      <button
        type="button"
        onClick={onSelectAll}
        disabled={allSelected}
        aria-label="Select all blocks"
        className="flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-primary)] disabled:opacity-40"
      >
        <ListChecks size={14} />
        All
      </button>
      <button type="button" onClick={copy} aria-label="Copy selected blocks" className="flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-primary)]">
        {copied ? <CheckCheck size={14} /> : <Copy size={14} />}
        {copied ? 'Copied' : 'Copy'}
      </button>
      {ai}
      <button type="button" onClick={onClear} aria-label="Clear selection" className="flex items-center justify-center rounded-full p-1.5 text-[var(--color-text-tertiary)]">
        <X size={14} />
      </button>
    </div>
  );
}
