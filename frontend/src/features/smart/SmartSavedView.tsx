/**
 * @file SmartSavedView.tsx
 * @description The saved view of a smart folder, stored or built-in: the name with its live count, a toolbar (the rule sentence, the List and Grid switch, the group and sort pills and a primary button), and the matches as a list or a grid.
 * Used by: SmartView (a stored folder, "Edit rules") and SmartBuiltinView (a built-in, "Edit a copy").
 */
import { useMemo, type ReactNode } from 'react';
import { SegmentedControl } from '@frameer/components';
import type { SmartQuestion } from '@/api/smartApi';
import { stageScroll } from '@frameer/shell/stageScroll';
import { STAGE_SCROLL_PT18 } from '@/lib/stageScroll';
import { useItemsStore } from '@/stores/itemsStore';
import { usePeopleStore } from '@/stores/peopleStore';
import { setDisplay } from '@/items/smart/builder';
import { countLabelOf } from '@/items/smart/matchCount';
import { smartSentence } from './sentence';
import { SmartBoard } from './SmartBoard';
import { SmartCalendar } from './SmartCalendar';
import { SmartResultGrid } from './SmartResultGrid';
import { SmartRecordList } from './SmartRecordList';
import { SmartResultList } from './SmartResultList';
import { AppLink } from '@frameer/shell/AppLink';
import { groupChoices, legacyTaskNotice, showsRows, sortChoices, type SmartDoc, type SmartGroupBy, type SmartSortBy, type SmartView as ViewMode } from '@/items/smartDoc';
import { useSmartResults } from '@/items/smart/useSmartResults';
import { Select } from '@frameer/components/ui';

const GROUP_LABELS: Record<SmartGroupBy, string> = { none: 'No grouping', kind: 'Group by kind', folder: 'Group by folder', due: 'Group by due date', day: 'Group by day' };
const SORT_LABELS: Record<SmartSortBy, string> = { due: 'Due', modified: 'Modified', created: 'Created', name: 'Name', size: 'Size', taken: 'Date taken' };
const PILL = 'h-8 rounded-[var(--radius-tab)] border border-[var(--line-2)] bg-[var(--paper)] px-2.5 text-sm font-medium text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

interface Props {
  name: string;
  glyph: ReactNode;
  doc: SmartDoc;
  question: SmartQuestion;
  /** Called with the changed document when the view, grouping or sort changes. */
  onChange: (doc: SmartDoc) => void;
  primary: { label: string; onClick: () => void };
  /** A second, quieter action next to the primary one. */
  secondary?: { label: string; onClick: () => void };
}

export function SmartSavedView({ name, glyph, doc, question, onChange, primary, secondary }: Props) {
  const byId = useItemsStore((s) => s.byId);
  const names = usePeopleStore((s) => s.names);
  const results = useSmartResults(useMemo(() => question, [question]));
  const sentence = smartSentence(doc, { folder: (id) => (id === 'root' ? 'Drive' : (byId[id]?.name ?? '')), user: (id) => names[id] ?? '' });
  const grid = doc.display.view === 'grid';
  const BUTTON = 'h-8 rounded-[10px] px-3.5 text-[13.5px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

  return (
    <div {...stageScroll} className={`flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-6 pb-24 ${STAGE_SCROLL_PT18}`}>
      <div className="flex items-center gap-3.5">
        {glyph}
        <div className="min-w-0">
          <h1 className="truncate text-[30px] font-bold tracking-[-0.025em] text-[var(--ink)]">{name}</h1>
          <p className="text-[13px] text-[var(--ink-2)]">Smart folder · {countLabelOf(results.total, results.capped, results.loading)} · updates live</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-sm text-[var(--ink-2)]" title={sentence}>
          {sentence}
        </p>
        <SegmentedControl<ViewMode>
          options={[
            { value: 'list', label: 'List' },
            { value: 'grid', label: 'Grid' },
            { value: 'board', label: 'Board' },
            { value: 'calendar', label: 'Calendar' },
          ]}
          value={doc.display.view}
          onChange={(view) => onChange(setDisplay(doc, { view }))}
        />
        <Select aria-label="Group by" value={doc.display.groupBy} onChange={(v) => onChange(setDisplay(doc, { groupBy: v as SmartGroupBy }))} className={PILL}>
          {groupChoices(doc).map((g) => (
            <Select.Option key={g} value={g}>
              {GROUP_LABELS[g]}
            </Select.Option>
          ))}
        </Select>
        <Select
          aria-label="Sort by"
          value={`${doc.display.sortBy}:${doc.display.sortDir}`}
          onChange={(v) => {
            const [sortBy, sortDir] = v.split(':');
            onChange(setDisplay(doc, { sortBy: sortBy as SmartSortBy, sortDir: sortDir === 'asc' ? 'asc' : 'desc' }));
          }}
          className={PILL}
        >
          {sortChoices(doc).flatMap((s) => [
            <Select.Option key={`${s}:asc`} value={`${s}:asc`}>
              {SORT_LABELS[s]}, ascending
            </Select.Option>,
            <Select.Option key={`${s}:desc`} value={`${s}:desc`}>
              {SORT_LABELS[s]}, descending
            </Select.Option>,
          ])}
        </Select>
        {secondary ? (
          <button type="button" onClick={secondary.onClick} className={`${BUTTON} border border-[var(--line-2)] bg-[var(--paper)] font-medium text-[var(--ink)] hover:bg-[var(--hover)]`}>
            {secondary.label}
          </button>
        ) : null}
        <button type="button" onClick={primary.onClick} className={`${BUTTON} bg-[var(--coral-strong)] font-semibold text-[var(--color-button-primary-text)] hover:opacity-90`}>
          {primary.label}
        </button>
      </div>

      {legacyTaskNotice(doc) !== null ? (
        <p role="status" data-testid="smart-task-rules-moved" className="text-xs text-[var(--ink-2)]">
          Task rules moved to Tasks views.{' '}
          <AppLink href="/tasks/all" className="rounded font-medium text-[var(--coral-ink)] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
            Open Tasks
          </AppLink>
        </p>
      ) : null}
      {results.error ? (
        <p role="alert" className="text-sm text-[var(--coral-ink)]">
          {results.error}
        </p>
      ) : null}
      {results.offlineAsOf ? (
        <p role="status" className="text-xs text-[var(--ink-2)]">
          Offline, as of {results.offlineAsOf.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. These rules need the server, so this is the last answer it gave.
        </p>
      ) : null}
      {results.partial ? <p className="text-xs text-[var(--ink-2)]">This is a partial answer: the rules are broad. Add a tag, a date or a folder to keep it fast.</p> : null}
      {showsRows(doc) ? (
        <div className="flex min-h-[320px] flex-1 flex-col">
          <SmartRecordList records={results.records} loading={results.loading} label={`Matches of ${name}`} />
        </div>
      ) : doc.display.view === 'board' ? (
        <SmartBoard rows={results.rows} groupBy={doc.display.groupBy} hasMore={results.hasMore} loading={results.loading} onLoadMore={results.loadMore} label={`Matches of ${name}`} />
      ) : doc.display.view === 'calendar' ? (
        <SmartCalendar rows={results.rows} sortBy={doc.display.sortBy} hasMore={results.hasMore} loading={results.loading} onLoadMore={results.loadMore} label={`Matches of ${name}`} />
      ) : grid ? (
        <SmartResultGrid rows={results.rows} hasMore={results.hasMore} loading={results.loading} onLoadMore={results.loadMore} label={`Matches of ${name}`} />
      ) : (
        <div className="flex min-h-[320px] flex-1 flex-col">
          <SmartResultList rows={results.rows} groupBy={doc.display.groupBy} hasMore={results.hasMore} loading={results.loading} onLoadMore={results.loadMore} label={`Matches of ${name}`} />
        </div>
      )}
    </div>
  );
}
