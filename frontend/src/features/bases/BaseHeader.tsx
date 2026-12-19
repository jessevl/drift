/**
 * @file BaseHeader.tsx
 * @description The title row of a base, laid out like a page's: the base's icon as a button that opens the icon and color picker, its name as a button that renames in place, a one-line description edited in place, and the view tabs at the right. The docked bar above carries only the breadcrumb, Share and More; this row scrolls away under the bar.
 * Used by: the base view.
 */
import { useState, type ReactNode } from 'react';
import { ItemGlyph } from '@/items/ItemGlyph';
import { TitleIconButton, TitleName } from '@/items/ui/ItemTitle';
import type { Item } from '@/items/types';

/** The description under the name: text that turns into a field on click (Enter saves, Escape cancels). */
function Description({ text, readOnly, onChange }: { text: string; readOnly: boolean; onChange: (text: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (readOnly && text === '') return null;
  if (draft === null) {
    return (
      <button
        type="button"
        disabled={readOnly}
        onClick={() => setDraft(text)}
        aria-label={text === '' ? 'Add a description' : 'Edit the description'}
        data-testid="base-description"
        className={`max-w-full truncate rounded-[var(--radius-tree)] px-1.5 text-left text-[13px] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] text-[var(--ink-2)] ${text === '' ? 'italic' : ''}`}
      >
        {text === '' ? 'Add a description' : text}
      </button>
    );
  }
  const done = (save: boolean) => {
    if (save) onChange(draft);
    setDraft(null);
  };
  return (
    <input
      autoFocus
      value={draft}
      maxLength={200}
      aria-label="Description"
      data-testid="base-description-input"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => done(true)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') done(true);
        if (event.key === 'Escape') done(false);
      }}
      className="w-full max-w-xl rounded-[var(--radius-tree)] bg-[var(--paper-2)] px-1.5 text-[13px] text-[var(--ink)] shadow-[inset_0_0_0_1.5px_var(--coral)] outline-none"
    />
  );
}

interface Props {
  item: Item;
  description: string;
  readOnly: boolean;
  onDescription: (text: string) => void;
  /** The view tabs, drawn at the right of the row. */
  children: ReactNode;
}

export function BaseHeader({ item, description, readOnly, onDescription, children }: Props) {
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="base-header">
      <div className="flex min-w-0 flex-1 items-center gap-3.5 basis-72">
        <TitleIconButton item={item}>
          <ItemGlyph item={item} size="md" />
        </TitleIconButton>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h1 id="stage-title" className="flex min-w-0 text-[24px] font-bold leading-tight tracking-[-0.02em] text-[var(--ink)]">
            <TitleName item={item} className="!text-[24px] !font-bold" />
          </h1>
          <Description text={description} readOnly={readOnly} onChange={onDescription} />
        </div>
      </div>
      <div className="min-w-0 max-w-full">{children}</div>
    </header>
  );
}
