/**
 * @file DateRangeFields.tsx
 * @description The controls of a date cell: a start input, an "End date" checkbox and, when it is on, an end input. Inputs are `date`, or `datetime-local` when the field keeps a time. The cell value is built by `buildDate`, so a reversed range is swapped and an equal one is a plain date. The checkbox is local state so a range whose end equals its start (stored as a single date) stays open while it is edited.
 * Used by: the field input (record panel and form) and the grid's date editor.
 */
import { useId, useState } from 'react';
import { buildDate, dateParts } from '@/items/bases/format';
import type { CellValue, FieldDef } from '@/items/bases/types';
import { CONTROL } from './controls';

interface Props {
  field: FieldDef;
  /** The cell: a date string or a `{start, end}` range. */
  value: CellValue;
  /** Reports the new cell value (null when the start is empty). */
  onChange: (value: CellValue) => void;
}

export function DateRangeFields({ field, value, onChange }: Props) {
  const withTime = field.config.time === true;
  const type = withTime ? 'datetime-local' : 'date';
  const size = withTime ? 16 : 10;
  const { start, end } = dateParts(value);
  const [hasEnd, setHasEnd] = useState(end !== undefined && end !== '');
  const toggleId = useId();
  const shownEnd = (end || start).slice(0, size);
  return (
    <div className="flex flex-col gap-1.5">
      <input
        type={type}
        aria-label={hasEnd ? `${field.name}, start` : field.name}
        value={start.slice(0, size)}
        onChange={(e) => onChange(buildDate(field, e.target.value, hasEnd ? shownEnd : null))}
        className={`${CONTROL} h-8`}
      />
      <label htmlFor={toggleId} className="flex items-center gap-2 text-[13px] text-[var(--ink)]">
        <input
          id={toggleId}
          type="checkbox"
          checked={hasEnd}
          onChange={(e) => {
            setHasEnd(e.target.checked);
            onChange(buildDate(field, start, e.target.checked ? start : null));
          }}
          className="h-4 w-4"
        />
        End date
      </label>
      {hasEnd ? <input type={type} aria-label={`${field.name}, end`} value={shownEnd} onChange={(e) => onChange(buildDate(field, start, e.target.value))} className={`${CONTROL} h-8`} /> : null}
    </div>
  );
}
