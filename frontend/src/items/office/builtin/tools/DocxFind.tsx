/**
 * @file DocxFind.tsx
 * @description Find and replace in a Word document, on Drift's surface: a floating card at the top right of the stage with the search field (the match count, previous and next), Match case, the replacement and Replace / Replace all. Searching uses the editor's search (it highlights the matches and scrolls to the current one); replacing finds the matches in the body's paragraphs (findMatches) and replaces them through a version-checked edit batch, one undo step. Ctrl/Cmd+F and +H open it (the editor's own find is off).
 * Used by: DocxPane.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocxEditorRef, DocxSearchState } from '@betteroffice/docx-react';
import { toastError } from '@frameer/components';
import { LineIcon } from '@frameer/icons/LineIcon';
import { findMatches, rangesToReplace } from './findMatches';
import { MenuField, PopoverButtons, TogglePill } from './menu';
import { FOCUS_RING, onMenuKeys } from './menuKit';

/** The document's body story, where the search looks. */
const BODY = 'body';

function NavButton({ label, icon, onClick, disabled }: { label: string; icon: 'chevronleft' | 'chevronright'; onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" data-menu-item="" aria-label={label} title={label} disabled={disabled} onClick={onClick} className={`flex h-[34px] w-[34px] flex-none items-center justify-center rounded-[var(--radius-tree)] text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] disabled:opacity-40 ${FOCUS_RING}`}>
      <LineIcon name={icon} size={16} inherit />
    </button>
  );
}

function FindCard({ api, close }: { api: DocxEditorRef; close: () => void }) {
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [state, setState] = useState<DocxSearchState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => api.onSearchChange(setState), [api]);
  useEffect(() => {
    if (!query) {
      api.clearSearch();
      return;
    }
    void api.search(query, { caseSensitive: matchCase }).then(setState, () => undefined);
  }, [api, query, matchCase]);
  useEffect(() => () => api.clearSearch(), [api]);

  const total = query ? (state?.total ?? 0) : 0;
  const current = state && state.current >= 0 ? state.current + 1 : 0;
  const status = !query ? '' : total === 0 ? 'No matches' : `${current} of ${total}`;

  /** Replaces the current match (`all` false) or every match, as one edit. */
  const replace = async (all: boolean) => {
    if (!query || total === 0) return;
    setBusy(true);
    const read = await api.readParagraphs({ story: BODY, view: 'accepted' });
    if (!read.ok) {
      setBusy(false);
      return toastError(read.failure.message);
    }
    const chosen = rangesToReplace(findMatches(read.paragraphs, query, matchCase), Math.max(0, current - 1), all);
    if (chosen.length === 0) return setBusy(false);
    const result = await api.applyEdits({ expectVersion: read.version, steps: chosen.map((target) => ({ op: 'replaceText' as const, target, text: replacement })) });
    setBusy(false);
    if (!result.ok) return toastError(result.failure.message);
    void api.search(query, { caseSensitive: matchCase }).then(setState, () => undefined);
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-1">
        <MenuField
          label="Find"
          placeholder="Find"
          value={query}
          onChange={setQuery}
          autoFocus
          onEnter={() => setState(api.searchNext())}
          lead={<LineIcon name="search" size={16} inherit className="text-[var(--ink-2)]" />}
          tail={status ? <span className="flex-none text-[12px] tabular-nums text-[var(--ink-2)]" aria-live="polite">{status}</span> : null}
        />
        <NavButton label="Previous match" icon="chevronleft" disabled={total === 0} onClick={() => setState(api.searchPrevious())} />
        <NavButton label="Next match" icon="chevronright" disabled={total === 0} onClick={() => setState(api.searchNext())} />
      </div>
      <MenuField label="Replace with" placeholder="Replace with" value={replacement} onChange={setReplacement} onEnter={() => void replace(false)} />
      <div className="flex gap-1.5">
        <TogglePill label="Match case" on={matchCase} onChange={setMatchCase} />
      </div>
      <div className="flex items-center justify-between">
        <button type="button" data-menu-item="" onClick={close} className={`rounded-full px-2.5 py-1.5 text-[13px] font-medium text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] ${FOCUS_RING}`}>
          Close
        </button>
        <PopoverButtons cancel={() => void replace(false)} cancelLabel="Replace" cancelDisabled={busy || total === 0} ok={() => void replace(true)} okLabel="Replace all" okDisabled={busy || total === 0} />
      </div>
    </div>
  );
}

/** The find card, opened by More → Find and replace (a `drift-docx-find` event) or Ctrl/Cmd+F and +H in the document. */
export function DocxFind({ api, refocus }: { api: DocxEditorRef | null; refocus: () => void }) {
  const [open, setOpen] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    refocus();
  }, [refocus]);
  useEffect(() => {
    const show = () => setOpen(true);
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (!(event.ctrlKey || event.metaKey) || (key !== 'f' && key !== 'h') || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element) || !event.target.closest('[data-testid="builtin-office"]')) return;
      event.preventDefault();
      setOpen(true);
      requestAnimationFrame(() => card.current?.querySelector<HTMLInputElement>('input')?.focus());
    };
    window.addEventListener('drift-docx-find', show);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('drift-docx-find', show);
      window.removeEventListener('keydown', onKey, true);
    };
  }, []);
  if (!open || !api) return null;
  return (
    <div
      ref={card}
      role="dialog"
      aria-label="Find and replace"
      data-testid="docx-find"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          close();
        } else onMenuKeys(event);
      }}
      className="absolute right-3 top-3 z-30 w-[324px] rounded-[var(--radius-track)] border border-[var(--line-2)] bg-[var(--paper)] p-3.5 shadow-[var(--shadow-float)]"
    >
      <FindCard api={api} close={close} />
    </div>
  );
}
