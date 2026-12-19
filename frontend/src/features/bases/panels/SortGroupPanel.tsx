/**
 * @file SortGroupPanel.tsx
 * @description The Sort and Group popovers: an ordered list of fields with a direction (and a bucket size for dates), added, changed and removed in place. Formulas, lookups and rollups sort and group by their result type (a date result gets a bucket size).
 * Used by: the base toolbar.
 */
import { ArrowDown, ArrowUp, Plus, Trash2 } from '@/items/icons/lucide';
import { resultTypeOf } from '@/items/bases/resultTypes';
import { liveFields, type BaseDoc, type DateBucket, type FieldDef, type GroupSpec, type SortSpec } from '@/items/bases/types';
import { Select } from '@frameer/components/ui';

const SELECT = 'h-8 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1.5 text-[13px] text-[var(--ink)]';
const BUCKETS: DateBucket[] = ['day', 'week', 'month', 'quarter', 'year'];
const SORTABLE = new Set(['text', 'longText', 'number', 'checkbox', 'select', 'multiSelect', 'status', 'date', 'rating', 'progress', 'url', 'email', 'phone', 'autoNumber', 'createdTime', 'lastEditedTime', 'formula', 'lookup', 'rollup']);
const GROUPABLE = new Set(['select', 'multiSelect', 'status', 'date', 'checkbox', 'text', 'number', 'rating', 'createdTime', 'lastEditedTime', 'formula', 'lookup', 'rollup']);

/** Whether a field groups by date buckets: a date field, or a computed field whose result is a date. */
function isDateField(doc: BaseDoc, f: FieldDef | undefined): boolean {
  if (!f) return false;
  return ['date', 'createdTime', 'lastEditedTime'].includes(f.type) || resultTypeOf(doc, f) === 'date';
}

interface Props<T> {
  doc: BaseDoc;
  items: T[];
  onChange: (next: T[]) => void;
}

function DirButton({ dir, onToggle }: { dir: 'asc' | 'desc'; onToggle: () => void }) {
  return (
    <button type="button" aria-label={dir === 'asc' ? 'Ascending, switch to descending' : 'Descending, switch to ascending'} onClick={onToggle} className="flex h-8 items-center gap-1 rounded-md border border-[var(--line-2)] px-2 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
      {dir === 'asc' ? <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />}
      {dir === 'asc' ? 'A → Z' : 'Z → A'}
    </button>
  );
}

export function SortPanel({ doc, items, onChange }: Props<SortSpec>) {
  const fields = liveFields(doc).filter((f) => SORTABLE.has(f.type));
  const unused = fields.filter((f) => !items.some((s) => s.field === f.id));
  return (
    <div className="w-[min(420px,92vw)] p-3" data-testid="sort-panel">
      {items.length === 0 ? <p className="mb-2 text-[13px] text-[var(--ink-2)]">Rows are in the order they were added.</p> : null}
      <div className="flex flex-col gap-2">
        {items.map((s, i) => (
          <div key={s.field} className="flex items-center gap-1.5" data-testid="sort-row">
            <Select aria-label="Sort field" className={SELECT} value={s.field} onChange={(v) => onChange(items.map((x, j) => (j === i ? { ...x, field: v } : x)))}>
              {fields.filter((f) => f.id === s.field || unused.includes(f)).map((f) => (
                <Select.Option key={f.id} value={f.id}>
                  {f.name}
                </Select.Option>
              ))}
            </Select>
            <DirButton dir={s.dir} onToggle={() => onChange(items.map((x, j) => (j === i ? { ...x, dir: x.dir === 'asc' ? 'desc' : 'asc' } : x)))} />
            <button type="button" aria-label="Remove sort" onClick={() => onChange(items.filter((_, j) => j !== i))} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-[var(--hover)]">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
      {unused[0] && items.length < 4 ? (
        <button type="button" onClick={() => unused[0] && onChange([...items, { field: unused[0].id, dir: 'asc' }])} className="mt-2 flex h-8 items-center gap-1 rounded-md px-2 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
          <Plus className="h-4 w-4" aria-hidden="true" /> Add sort
        </button>
      ) : null}
    </div>
  );
}

export function GroupPanel({ doc, items, onChange }: Props<GroupSpec>) {
  const fields = liveFields(doc).filter((f) => GROUPABLE.has(f.type));
  const unused = fields.filter((f) => !items.some((g) => g.field === f.id));
  return (
    <div className="w-[min(460px,92vw)] p-3" data-testid="group-panel">
      {items.length === 0 ? <p className="mb-2 text-[13px] text-[var(--ink-2)]">Rows are not grouped.</p> : null}
      <div className="flex flex-col gap-2">
        {items.map((g, i) => {
          const isDate = isDateField(doc, doc.fields[g.field]);
          return (
            <div key={g.field} className="flex flex-wrap items-center gap-1.5" data-testid="group-row">
              <Select aria-label="Group field" className={SELECT} value={g.field} onChange={(v) => onChange(items.map((x, j) => (j === i ? { ...x, field: v } : x)))}>
                {fields.filter((f) => f.id === g.field || unused.includes(f)).map((f) => (
                  <Select.Option key={f.id} value={f.id}>
                    {f.name}
                  </Select.Option>
                ))}
              </Select>
              {isDate ? (
                <Select aria-label="Date bucket" className={SELECT} value={g.bucket ?? 'day'} onChange={(v) => onChange(items.map((x, j) => (j === i ? { ...x, bucket: v as DateBucket } : x)))}>
                  {BUCKETS.map((b) => (
                    <Select.Option key={b} value={b}>
                      {b}
                    </Select.Option>
                  ))}
                </Select>
              ) : null}
              <DirButton dir={g.dir} onToggle={() => onChange(items.map((x, j) => (j === i ? { ...x, dir: x.dir === 'asc' ? 'desc' : 'asc' } : x)))} />
              <button type="button" aria-label="Remove grouping" onClick={() => onChange(items.filter((_, j) => j !== i))} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-[var(--hover)]">
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
      {unused[0] && items.length < 3 ? (
        <button type="button" onClick={() => unused[0] && onChange([...items, { field: unused[0].id, dir: 'asc' }])} className="mt-2 flex h-8 items-center gap-1 rounded-md px-2 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
          <Plus className="h-4 w-4" aria-hidden="true" /> Add grouping
        </button>
      ) : null}
    </div>
  );
}
