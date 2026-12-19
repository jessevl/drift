/**
 * @file RecordPanel.tsx
 * @description The side panel stepping into one record of the base: a back arrow, "Base › Record" and "4 of 10", the record's name, a property row for each field (the same row style as Drive's info pane, each with its editor; long text takes "@" mentions), the tasks made from the record, its comment thread and its history. Esc or the arrow returns to the base; the up and down arrows walk the records. No tabs: one scroll.
 * Used by: the base side panel.
 */
import { useEffect, useMemo } from 'react';
import { ArrowLeft, ChevronRight, Trash2 } from '@/items/icons/lucide';
import { cellText } from '@/items/bases/format';
import { liveFields, type BaseDoc, type BaseRow } from '@/items/bases/types';
import { useBaseRecordStore } from '@/stores/baseRecordStore';
import { FieldInput } from '../fields/FieldInput';
import { FieldTypeIcon } from '../fieldIcons';
import { CellView } from '../grid/Cell';
import { useRowActions } from '../grid/useRowActions';
import { HistoryTab } from '../HistoryTab';
import { keptText, shownValue } from '../shownValue';
import { LongTextMentions } from './LongTextMentions';
import { neighbourId, recordPosition, walksRecords } from './recordNav';
import { RowComments } from './RowComments';
import { RowTasks } from './RowTasks';

const KICKER = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';
const FOCUS = 'focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';
/** The title's input wears no box: it reads as the heading and shows its field on focus. */
const TITLE_INPUT = '[&_input]:!h-9 [&_input]:!border-transparent [&_input]:!bg-transparent [&_input]:!px-0 [&_input]:!text-[22px] [&_input]:!font-bold [&_input]:!tracking-[-0.02em] [&_input:focus]:!border-b-[var(--coral-line)]';

interface Props {
  baseId: string;
  baseName: string;
  doc: BaseDoc;
  row: BaseRow;
  readOnly: boolean;
}

export function RecordPanel({ baseId, baseName, doc, row, readOnly }: Props) {
  const rows = useBaseRecordStore((s) => s.rows);
  const open = useBaseRecordStore((s) => s.open);
  const actions = useRowActions(baseId);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const position = recordPosition(rows, row.id);
  const primary = doc.fields[doc.primaryField];
  const others = liveFields(doc).filter((f) => f.id !== doc.primaryField);
  const title = primary ? cellText(primary, shownValue(doc, row, primary)) : '';

  // Esc returns to the base and the vertical arrows walk the records, from anywhere that does not use the key itself.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape' && !(event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [role="menu"], [role="dialog"], [role="listbox"]'))) {
        open(null);
        return;
      }
      const step = walksRecords(event.key, event.target);
      // Only from the panel itself or from nowhere in particular: in the grid the arrows move the selection.
      const here = event.target === document.body || (event.target instanceof HTMLElement && event.target.closest('[data-testid="record-panel"]') !== null);
      if (step === 0 || !here) return;
      const next = neighbourId(useBaseRecordStore.getState().rows, row.id, step);
      if (next && next !== row.id) {
        event.preventDefault();
        open(next);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, row.id]);

  const change = (fieldId: string, value: unknown) => actions.setCells({ [row.id]: { [fieldId]: value } }, byId);

  return (
    <div data-testid="record-panel" className="flex flex-col">
      <div className="flex h-12 items-center gap-1.5 border-b border-[var(--line)] px-3 text-[13.5px]">
        <button type="button" aria-label="Back to the base" data-testid="record-back" onClick={() => open(null)} className={`flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center rounded-[9px] border border-[var(--line-2)] text-[var(--ink-2)] hover:bg-[var(--hover)] ${FOCUS}`}>
          <ArrowLeft className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
        </button>
        <span className="min-w-0 truncate text-[var(--ink-2)]">{baseName}</span>
        <ChevronRight className="h-3.5 w-3.5 flex-shrink-0 text-[var(--ink-3)]" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-semibold text-[var(--ink)]">{title || 'Untitled'}</span>
        {position ? (
          <span className="flex-shrink-0 text-xs text-[var(--ink-2)]" data-testid="record-position">
            {position.place} of {position.total}
          </span>
        ) : null}
      </div>
      <div className="flex flex-col gap-2.5 px-[18px] pb-[18px] pt-4">
        <div className={TITLE_INPUT} role="group" aria-label="Record name">
          {primary && !readOnly && !primary.readOnly ? (
            <FieldInput key={`${row.id}:${JSON.stringify(shownValue(doc, row, primary) ?? null)}`} field={primary} row={row} value={shownValue(doc, row, primary)} onChange={(v) => change(primary.id, v)} />
          ) : (
            <h2 className="text-[22px] font-bold tracking-[-0.02em] text-[var(--ink)]">{title || 'Untitled'}</h2>
          )}
        </div>
        <div className="flex flex-col gap-2" role="list" aria-label="Properties">
          {others.map((field) => (
            <div key={field.id} role="listitem" data-testid={`record-prop-${field.id}`} className="flex min-h-10 items-start gap-2.5 rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)] px-3 py-1.5 text-[13px]">
              <FieldTypeIcon type={field.type} className="mt-1.5 h-4 w-4 text-[var(--ink-2)]" />
              <span className="mt-1 w-[84px] flex-shrink-0 truncate text-[var(--ink-2)]" title={field.name}>
                {field.name}
              </span>
              <div className="min-w-0 flex-1" role="group" aria-label={field.name}>
                {field.type === 'longText' && !readOnly && !field.readOnly ? (
                  <LongTextMentions
                    key={`${row.id}:${field.id}:${JSON.stringify(shownValue(doc, row, field) ?? null)}`}
                    baseId={baseId}
                    rowId={row.id}
                    fieldId={field.id}
                    label={field.name}
                    value={typeof shownValue(doc, row, field) === 'string' ? String(shownValue(doc, row, field)) : ''}
                    onChange={(v) => change(field.id, v === '' ? null : v)}
                  />
                ) : readOnly || field.readOnly ? (
                  <div className="min-h-8 py-1">
                    <CellView field={field} value={shownValue(doc, row, field)} kept={keptText(row, field)} />
                  </div>
                ) : (
                  <FieldInput key={`${row.id}:${field.id}:${JSON.stringify(shownValue(doc, row, field) ?? null)}`} field={field} row={row} value={shownValue(doc, row, field)} onChange={(v) => change(field.id, v)} />
                )}
              </div>
            </div>
          ))}
        </div>
        <h3 className={`${KICKER} mt-2`}>Tasks</h3>
        <RowTasks baseId={baseId} baseName={baseName} rowId={row.id} title={title} readOnly={readOnly} />
        <h3 className={`${KICKER} mt-2`}>Comments</h3>
        <RowComments baseId={baseId} rowId={row.id} readOnly={readOnly} />
        <h3 className={`${KICKER} mt-2`}>History</h3>
        <HistoryTab doc={doc} baseId={baseId} rowId={row.id} version={row.updated} />
        {!readOnly ? (
          <button
            type="button"
            aria-label="Delete record"
            onClick={() => {
              actions.deleteRows([row.id]);
              open(null);
            }}
            className={`mt-2 flex h-9 items-center justify-center gap-2 self-start rounded-full border border-[var(--line-2)] px-4 text-[13px] font-medium text-[var(--coral-ink)] hover:bg-[var(--hover)] ${FOCUS}`}
          >
            <Trash2 className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
            Delete record
          </button>
        ) : null}
      </div>
    </div>
  );
}
