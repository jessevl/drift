/**
 * @file SmartEditor.tsx
 * @description The rule editor of a smart folder (the SmartBuilder board): "Editing rules" with Cancel and Save smart folder, the folder's name and a live count, a natural-language field that turns a sentence into rules, the sentence builder, the live preview (grouped and sorted as the folder will be), and the settings column. Nothing is saved until Save; leaving with changes asks first.
 *
 * Used by: the smart folder view.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles } from '@/items/icons/lucide';
import { toastError, toastSuccess } from '@frameer/components';
import { ConfirmDiscardModal } from '@/items/ConfirmDiscardModal';
import { ItemGlyph } from '@/items/ItemGlyph';
import { splitExtension, withExtension } from '@/items/registry';
import { stageScroll } from '@frameer/shell/stageScroll';
import { STAGE_SCROLL_PT6 } from '@/lib/stageScroll';
import { useItemsStore } from '@/stores/itemsStore';
import { useNavigationBlockerStore } from '@frameer/stores';
import { useSmartDocStore } from '@/stores/smartDocStore';
import { useSmartUiStore } from '@/stores/smartUiStore';
import { setDisplay } from '@/items/smart/builder';
import { parseSmartSentence } from './parseSmartSentence';
import { RuleBuilder } from '@/items/smart/RuleBuilder';
import { SmartRecordList } from './SmartRecordList';
import { SmartResultList } from './SmartResultList';
import { SmartSettings } from './SmartSettings';
import { countLabelOf } from '@/items/smart/matchCount';
import { groupChoices, showsRows, sortChoices, type SmartDoc, type SmartGroupBy, type SmartSortBy } from '@/items/smartDoc';
import { useSmartResults } from '@/items/smart/useSmartResults';
import { Select } from '@frameer/components/ui';

const GROUP_LABELS: Record<SmartGroupBy, string> = { none: 'Nothing', kind: 'Kind', folder: 'Folder', due: 'Due date', day: 'Day' };
const SORT_LABELS: Record<SmartSortBy, string> = { due: 'Due', modified: 'Modified', created: 'Created', name: 'Name', size: 'Size', taken: 'Date taken' };

const PILL_SELECT = 'h-[26px] rounded-lg bg-[var(--paper-3)] px-2 text-[12.5px] font-medium text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

export function SmartEditor({ itemId, stored }: { itemId: string; stored: SmartDoc }) {
  const item = useItemsStore((s) => s.byId[itemId]);
  const byId = useItemsStore((s) => s.byId);
  const [draft, setDraft] = useState<SmartDoc>(stored);
  const [name, setName] = useState(() => (item ? splitExtension(item.name, item.type).base : ''));
  const [sentence, setSentence] = useState('');
  const [turned, setTurned] = useState<{ rules: number; ignored: string[] } | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const focusName = useSmartUiStore((s) => s.focusName === itemId);

  const storedName = item ? splitExtension(item.name, item.type).base : '';
  const dirty = JSON.stringify(draft) !== JSON.stringify(stored) || name !== storedName;
  const blockerKey = `smart-editor:${itemId}`;
  useEffect(() => {
    useNavigationBlockerStore.getState().setDirty(blockerKey, dirty);
    return () => useNavigationBlockerStore.getState().clearDirty(blockerKey);
  }, [blockerKey, dirty]);

  useEffect(() => {
    if (focusName) {
      nameRef.current?.focus();
      nameRef.current?.select();
      useSmartUiStore.getState().clearFocusName();
    }
  }, [focusName]);

  const results = useSmartResults(useMemo(() => ({ doc: draft }), [draft]));
  const folders = useMemo(() => Object.values(byId).filter((i) => i.type === 'folder' && !i.deleted).map((i) => ({ id: i.id, name: i.name })), [byId]);

  // The sentence becomes rules once typing pauses, or at once on Enter.
  const applied = useRef('');
  const apply = (text: string) => {
    if (text.trim() === '' || text === applied.current) return;
    applied.current = text;
    const parsed = parseSmartSentence(text, { folders });
    setDraft((current) => ({ ...current, show: parsed.show, scope: parsed.scope ?? { kind: 'workspace' }, root: { op: 'all', rules: parsed.rules } }));
    setTurned({ rules: parsed.rules.length, ignored: parsed.ignored });
  };
  useEffect(() => {
    if (sentence.trim() === '') return;
    const timer = setTimeout(() => apply(sentence), 700);
    return () => clearTimeout(timer);
    // `apply` closes over `folders`, which changes with the tree; the sentence is what triggers it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sentence]);

  const stop = () => useSmartUiStore.getState().stopEdit(itemId);
  const save = async () => {
    if (results.error) {
      toastError(`Fix the rules first: ${results.error}`);
      return;
    }
    try {
      await useSmartDocStore.getState().save(itemId, draft);
      const trimmed = name.trim();
      if (item && trimmed !== '' && trimmed !== storedName) await useItemsStore.getState().renameItem(itemId, withExtension(trimmed, item.type));
      useNavigationBlockerStore.getState().clearDirty(blockerKey);
      toastSuccess('Saved smart folder');
      stop();
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'Could not save the smart folder');
    }
  };
  const cancel = () => (dirty ? setConfirmCancel(true) : stop());

  const subtitle = `Smart folder · ${countLabelOf(results.total, results.capped, results.loading)} · updates live`;
  const BUTTON = 'h-[34px] rounded-[10px] px-3.5 text-[13.5px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

  return (
    <div {...stageScroll} className={`flex min-h-0 flex-1 flex-col overflow-auto ${STAGE_SCROLL_PT6}`} data-testid="smart-editor">
      <div className="flex items-center gap-2 border-b border-[var(--line)] px-6 py-3">
        <span className="inline-flex h-[22px] items-center rounded-full bg-[var(--paper-3)] px-2.5 text-xs font-semibold text-[var(--ink-2)]">Editing rules</span>
        <span className="flex-1" />
        <button type="button" onClick={cancel} className={`${BUTTON} border border-[var(--line-2)] bg-[var(--paper)] font-medium text-[var(--ink)] hover:bg-[var(--hover)]`}>
          Cancel
        </button>
        <button type="button" onClick={() => void save()} className={`${BUTTON} bg-[var(--coral-strong)] font-semibold text-[var(--color-button-primary-text)] hover:opacity-90`}>
          Save smart folder
        </button>
      </div>

      <div className="flex flex-1 flex-col gap-6 px-6 py-5 lg:flex-row">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <div className="flex items-center gap-3.5">
            {item ? <ItemGlyph item={item} size="lg" /> : null}
            <div className="min-w-0">
              <input
                ref={nameRef}
                aria-label="Name of the smart folder"
                value={name}
                onChange={(event) => setName(event.target.value)}
                className="w-full min-w-0 rounded-md bg-transparent text-[30px] font-bold tracking-[-0.025em] text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              />
              <p className="text-[13px] text-[var(--ink-2)]">{subtitle}</p>
            </div>
          </div>

          <label className="flex h-[46px] items-center gap-2.5 rounded-[14px] border border-[var(--line)] bg-[var(--paper-2)] px-3.5 text-sm">
            <Sparkles className="h-4 w-4 flex-none text-[var(--ink-2)]" strokeWidth={1.7} aria-hidden="true" />
            <input
              aria-label="Describe what this folder should show"
              value={sentence}
              placeholder="Describe it: pdf files #tax modified this month"
              onChange={(event) => setSentence(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  apply(sentence);
                }
              }}
              className="min-w-0 flex-1 bg-transparent text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
            />
            {turned ? (
              <span role="status" className="flex-none text-xs font-medium text-[var(--ink-2)]">
                Turned into {turned.rules} {turned.rules === 1 ? 'rule' : 'rules'}
                {turned.ignored.length > 0 ? ` · skipped “${turned.ignored.join(' ')}”` : ''}
              </span>
            ) : null}
          </label>

          <RuleBuilder doc={draft} onChange={setDraft} />
          {results.plan && results.plan !== 'indexed' ? (
            <p className="text-xs text-[var(--ink-2)]">This rule is broad. Add a tag, a date or a folder to keep it fast.</p>
          ) : null}

          <section aria-label="Preview" className="flex min-h-[260px] flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-[15px] font-semibold text-[var(--ink)]">Preview · {countLabelOf(results.total, results.capped, results.loading)}</h2>
              <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--ink-2)]">
                grouped by
                <Select aria-label="Group by" value={draft.display.groupBy} onChange={(v) => setDraft(setDisplay(draft, { groupBy: v as SmartGroupBy }))} className={PILL_SELECT}>
                  {groupChoices(draft).map((g) => (
                    <Select.Option key={g} value={g}>
                      {GROUP_LABELS[g]}
                    </Select.Option>
                  ))}
                </Select>
              </label>
              <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--ink-2)]">
                sorted by
                <Select aria-label="Sort by" value={draft.display.sortBy} onChange={(v) => setDraft(setDisplay(draft, { sortBy: v as SmartSortBy }))} className={PILL_SELECT}>
                  {sortChoices(draft).map((s) => (
                    <Select.Option key={s} value={s}>
                      {SORT_LABELS[s]}
                    </Select.Option>
                  ))}
                </Select>
                <Select aria-label="Sort direction" value={draft.display.sortDir} onChange={(v) => setDraft(setDisplay(draft, { sortDir: v === 'desc' ? 'desc' : 'asc' }))} className={PILL_SELECT}>
                  <Select.Option value="asc">ascending</Select.Option>
                  <Select.Option value="desc">descending</Select.Option>
                </Select>
              </label>
            </div>
            {results.error ? <p role="alert" className="text-sm text-[var(--coral-ink)]">{results.error}</p> : null}
            {showsRows(draft) ? (
              <SmartRecordList records={results.records} loading={results.loading} label="Preview of the matches" className="h-[420px]" />
            ) : (
              <SmartResultList rows={results.rows} groupBy={draft.display.groupBy} hasMore={results.hasMore} loading={results.loading} onLoadMore={results.loadMore} label="Preview of the matches" className="h-[420px]" />
            )}
          </section>
        </div>

        <SmartSettings doc={draft} onChange={setDraft} />
      </div>

      <ConfirmDiscardModal
        open={confirmCancel}
        onCancel={() => setConfirmCancel(false)}
        onDiscard={() => {
          setConfirmCancel(false);
          useNavigationBlockerStore.getState().clearDirty(blockerKey);
          stop();
        }}
        message="Your changes to the rules will be lost."
      />
    </div>
  );
}
