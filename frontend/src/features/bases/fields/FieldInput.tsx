/**
 * @file FieldInput.tsx
 * @description The form control of one field for panels and forms (the expand panel, the form view): checkbox, option lists, date, text and numbers, members (the member picker), relations and links, attachments, and the read-only display of computed types. Text is committed on blur or Enter, the other controls on change.
 * Used by: the expand panel and the form view.
 */
import { useState } from 'react';
import { cellText, dateParts, optionsOf, parseCellText, withDatePart } from '@/items/bases/format';
import type { BaseRow, CellValue, FieldDef } from '@/items/bases/types';
import { CellView } from '../grid/Cell';
import { LinkCellView, LinkEditor } from '../grid/LinkCells';
import { RelationPicker } from './RelationPicker';
import { MemberChips, MemberPicker } from './MemberCells';
import { AttachmentInput } from './AttachmentInput';
import { CONTROL } from './controls';
import { Select } from '@frameer/components/ui';


/** A page or item field: the link as a chip, and a button for the link menu (link, create a page, clear). */
function LinkField({ field, value, row, onChange }: { field: FieldDef; value: CellValue; row: BaseRow; onChange: (v: CellValue) => void }) {
  const [open, setOpen] = useState(false);
  const empty = value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1 text-[13px]">
        <LinkCellView field={field} value={value} />
      </div>
      <span className="relative flex-shrink-0">
        <button type="button" data-testid={`link-${field.id}`} onClick={() => setOpen(true)} className="h-8 rounded-md border border-[var(--line-2)] px-2 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
          {field.type === 'page' ? (empty ? 'Link or create page' : 'Change page') : 'Add item'}
        </button>
        {open ? (
          <span className="absolute inset-0">
            <LinkEditor field={field} value={value} row={row} onCommit={(v) => { setOpen(false); onChange(v); }} onCancel={() => setOpen(false)} />
          </span>
        ) : null}
      </span>
    </div>
  );
}

/** A relation field: the related rows as chips and a button that opens the record picker. */
function RelationField({ field, value, onChange }: { field: FieldDef; value: CellValue; onChange: (v: CellValue) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1 text-[13px]">
        <CellView field={field} value={value} />
      </div>
      <span className="relative flex-shrink-0">
        <button type="button" data-testid={`relation-${field.id}`} onClick={() => setOpen(true)} className="h-8 rounded-md border border-[var(--line-2)] px-2 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
          Link rows
        </button>
        {open ? (
          <span className="absolute inset-0">
            <RelationPicker field={field} value={value} onCommit={(v) => { setOpen(false); onChange(v); }} onCancel={() => setOpen(false)} />
          </span>
        ) : null}
      </span>
    </div>
  );
}

/** A member field: the people as avatars and names, and a button that opens the member picker. */
function MemberField({ field, value, onChange }: { field: FieldDef; value: CellValue; onChange: (v: CellValue) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1 text-[13px]">
        <MemberChips value={value} />
      </div>
      <span className="relative flex-shrink-0">
        <button type="button" data-testid={`member-${field.id}`} aria-label={`Choose ${field.name}`} onClick={() => setOpen(true)} className="h-8 rounded-md border border-[var(--line-2)] px-2 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
          {field.config.multiple === true ? 'Choose members' : 'Choose a member'}
        </button>
        {open ? (
          <span className="absolute inset-0">
            <MemberPicker field={field} value={value} onCommit={(v) => { setOpen(false); onChange(v); }} onCancel={() => setOpen(false)} />
          </span>
        ) : null}
      </span>
    </div>
  );
}

/** `row` is needed by page and item fields ("create a page from this row"); without it they show read-only. */
export function FieldInput({ field, value, row, onChange }: { field: FieldDef; value: CellValue; row?: BaseRow; onChange: (v: CellValue) => void }) {
  const [text, setText] = useState(cellText(field, value));
  const commitText = () => {
    const parsed = parseCellText(field, text);
    if (parsed.ok) {
      if (JSON.stringify(parsed.value ?? null) !== JSON.stringify(value ?? null)) onChange(parsed.value);
    } else setText(cellText(field, value));
  };
  switch (field.type) {
    case 'relation':
      return typeof field.config.reverseOf === 'string' && field.config.reverseOf !== '' ? <div className="min-h-8 py-1 text-[13px]"><CellView field={field} value={value} /></div> : <RelationField field={field} value={value} onChange={onChange} />;
    case 'page':
    case 'item':
      return row ? <LinkField field={field} value={value} row={row} onChange={onChange} /> : <div className="min-h-8 py-1 text-[13px]"><CellView field={field} value={value} /></div>;
    case 'member':
      return field.readOnly ? <div className="min-h-8 py-1 text-[13px]"><CellView field={field} value={value} /></div> : <MemberField field={field} value={value} onChange={onChange} />;
    case 'checkbox':
      return <input type="checkbox" aria-label={field.name} checked={value === true} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4" />;
    case 'select':
    case 'status':
      return (
        <Select aria-label={field.name} value={typeof value === 'string' ? value : ''} onChange={(v) => onChange(v === '' ? null : v)} className={`${CONTROL} h-8`}>
          <Select.Option value="" />
          {optionsOf(field).map((o) => (
            <Select.Option key={o.id} value={o.id}>
              {o.name}
            </Select.Option>
          ))}
        </Select>
      );
    case 'multiSelect': {
      const picked = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {optionsOf(field).map((o) => (
            <label key={o.id} className="flex items-center gap-1 text-[13px] text-[var(--ink)]">
              <input type="checkbox" checked={picked.includes(o.id)} onChange={(e) => { const next = e.target.checked ? [...picked, o.id] : picked.filter((x) => x !== o.id); onChange(next.length > 0 ? next : null); }} />
              {o.name}
            </label>
          ))}
        </div>
      );
    }
    case 'date': {
      // Time and the end of a range are kept: the input type follows the field, and a range edits both ends.
      const withTime = field.config.time === true;
      const parts = dateParts(value);
      const cut = (iso: string | undefined) => (iso ? (withTime ? iso.slice(0, 16) : iso.slice(0, 10)) : '');
      const input = (part: 'start' | 'end', label: string) => (
        <input
          type={withTime ? 'datetime-local' : 'date'}
          aria-label={label}
          value={cut(parts[part])}
          onChange={(e) => onChange(withDatePart(value, part, e.target.value === '' ? null : e.target.value))}
          className={`${CONTROL} h-8`}
        />
      );
      if (parts.end === undefined) return input('start', field.name);
      return (
        <div className="flex items-center gap-2">
          {input('start', `${field.name}, start`)}
          <span className="text-[var(--ink-2)]">to</span>
          {input('end', `${field.name}, end`)}
        </div>
      );
    }
    case 'longText':
      return <textarea aria-label={field.name} rows={4} value={text} onChange={(e) => setText(e.target.value)} onBlur={commitText} className={`${CONTROL} py-1`} />;
    case 'text':
    case 'number':
    case 'url':
    case 'email':
    case 'phone':
    case 'rating':
    case 'progress':
      return <input aria-label={field.name} value={text} onChange={(e) => setText(e.target.value)} onBlur={commitText} onKeyDown={(e) => e.key === 'Enter' && commitText()} className={`${CONTROL} h-8`} />;
    case 'attachment':
      return <AttachmentInput label={field.name} value={value} onChange={onChange} />;
    default:
      return <div className="min-h-8 py-1 text-[13px]"><CellView field={field} value={value} /></div>;
  }
}

