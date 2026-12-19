/**
 * @file SmartRulesSheet.tsx
 * @description The rules of a smart folder as a page of the side panel (the Info panel's page pattern, like Versions): a back chevron, "Rules" with the folder's name, the live count and the sentence builder, edited in place. A change is saved after a short pause and when the sheet closes, so there is no Save button; the count follows the draft. "Open full editor" hands over to the stage editor (name, sentence field, preview, settings).
 * Used by: InfoPanel (lazy, while the folder's sheet is open in `smartUiStore`).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toastError } from '@frameer/components';
import { LineIcon } from '@frameer/icons/LineIcon';
import { ChevronLeft } from '@/items/icons/lucide';
import { countLabelOf } from '@/items/smart/matchCount';
import { RuleBuilder } from '@/items/smart/RuleBuilder';
import { useSmartResults } from '@/items/smart/useSmartResults';
import type { SmartDoc } from '@/items/smartDoc';
import type { Item } from '@/items/types';
import { ItemName } from '@/items/ui/ItemName';
import { useSmartDoc, useSmartDocStore } from '@/stores/smartDocStore';
import { useSmartUiStore } from '@/stores/smartUiStore';

const SAVE_PAUSE_MS = 600;

export function SmartRulesSheet({ item }: { item: Item }) {
  const stored = useSmartDoc(item.id);
  if (stored === undefined) return <p className="px-3 py-4 text-sm text-[var(--ink-2)]">Opening the rules…</p>;
  if (stored === null) {
    return (
      <Frame item={item} onBack={() => useSmartUiStore.getState().closeSheet(item.id)}>
        <p className="px-1 text-sm text-[var(--ink-2)]">These rules cannot be read. You can start them over in the full editor.</p>
        <FullEditorButton itemId={item.id} />
      </Frame>
    );
  }
  return <Editing item={item} stored={stored} />;
}

function Editing({ item, stored }: { item: Item; stored: SmartDoc }) {
  const [draft, setDraft] = useState<SmartDoc>(stored);
  // The last document written, so closing does not write the same thing twice.
  const written = useRef(JSON.stringify(stored));
  const latest = useRef(draft);
  const results = useSmartResults(useMemo(() => ({ doc: draft }), [draft]));

  const flush = (doc: SmartDoc) => {
    const text = JSON.stringify(doc);
    if (text === written.current) return;
    written.current = text;
    useSmartDocStore
      .getState()
      .save(item.id, doc)
      .catch((error: unknown) => toastError(error instanceof Error ? error.message : 'Could not save the rules'));
  };

  useEffect(() => {
    latest.current = draft;
    const timer = setTimeout(() => flush(draft), SAVE_PAUSE_MS);
    return () => clearTimeout(timer);
    // `flush` only reads refs and the item id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
  // Leaving the panel keeps what was changed during the pause.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => flush(latest.current), []);

  const leave = () => {
    flush(draft);
    useSmartUiStore.getState().closeSheet(item.id);
  };
  return (
    <Frame item={item} onBack={leave}>
      <p role="status" className="px-1 text-[12.5px] text-[var(--ink-2)]">
        {countLabelOf(results.total, results.capped, results.loading)} · saved as you edit
      </p>
      {results.error ? (
        <p role="alert" className="px-1 text-sm text-[var(--coral-ink)]">
          {results.error}
        </p>
      ) : null}
      <RuleBuilder doc={draft} onChange={setDraft} />
      <FullEditorButton itemId={item.id} before={leave} />
    </Frame>
  );
}

function FullEditorButton({ itemId, before }: { itemId: string; before?: () => void }) {
  return (
    <button
      type="button"
      onClick={() => {
        before?.();
        useSmartUiStore.getState().startEdit(itemId);
      }}
      className="self-start rounded-[10px] border border-[var(--line-2)] bg-[var(--paper)] px-3 py-1.5 text-[13px] font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
    >
      Open full editor
    </button>
  );
}

function Frame({ item, onBack, children }: { item: Item; onBack: () => void; children: ReactNode }) {
  return (
    <section aria-label="Rules" data-testid="smart-rules-sheet" className="flex flex-col gap-3 px-3 pb-4 pt-3">
      <div className="flex h-9 items-center gap-1.5">
        <button
          type="button"
          aria-label="Back to Info"
          onClick={onBack}
          className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
        </button>
        <LineIcon name="filter" size={18} inherit className="gi-static text-[var(--ink-2)]" />
        <h2 className="text-sm font-semibold text-[var(--ink)]">Rules</h2>
        <span className="min-w-0 truncate text-[12.5px] text-[var(--ink-2)]">
          <ItemName name={item.name} type={item.type} />
        </span>
      </div>
      {children}
    </section>
  );
}
