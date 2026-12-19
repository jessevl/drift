/**
 * @file ValueEditors.tsx
 * @description The value editor of a rule, chosen by the value kind of its operator: kind chips, text, a tag picker, people (me and the workspace's members), a duration, dates, sizes with units, yes or no, a folder (through the destination picker, with "include subfolders") and bases (chips). Every control is a real input or button with a label that reads like the sentence.
 * Used by: RuleRow.
 */
import { useMemo, useState } from 'react';
import { GeoEditor } from './GeoEditor';
import { X } from '@/items/icons/lucide';
import { SMART_DURATION_UNITS, type SmartValueKind } from '@/generated/smartFields';
import { collectTags } from '@/items/filters';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useItemsStore } from '@/stores/itemsStore';
import { usePeopleStore } from '@/stores/peopleStore';
import { bytesOf, bytesRangeOf, dateOf, durationOf, placeOf, rangeOf, stringsOf, textOf, type SmartDurationUnit } from '@/items/smartDoc';
import { Select } from '@frameer/components/ui';

/** The kinds the `kind` rule offers (the server's list, minus the folder-like types a file rule never needs). */
const KIND_CHOICES = ['pdf', 'image', 'video', 'audio', 'document', 'slides', 'text', 'sheet', 'archive', 'code', 'shortcut', 'other', 'folder', 'page', 'tasks', 'whiteboard'];

const FIELD = 'h-8 rounded-[9px] border border-[var(--line-2)] bg-[var(--paper)] px-2 text-sm text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
const CHIP = 'inline-flex h-8 items-center gap-1 rounded-[9px] px-2.5 text-sm font-semibold bg-[var(--coral-soft)] text-[var(--coral-ink)]';
const PLAIN_CHIP = 'inline-flex h-7 items-center rounded-[9px] border px-2.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

const SIZE_UNITS = [
  { label: 'KB', factor: 1024 },
  { label: 'MB', factor: 1024 ** 2 },
  { label: 'GB', factor: 1024 ** 3 },
] as const;

function toggle(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

interface EditorProps {
  kind: SmartValueKind;
  value: unknown;
  onChange: (value: unknown) => void;
  /** What the rule says, for labels: "Tag has any of". */
  label: string;
}

function ChoiceChips({ choices, selected, onChange, label }: { choices: ReadonlyArray<{ id: string; label: string }>; selected: string[]; onChange: (next: string[]) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {choices.map((choice) => {
        const on = selected.includes(choice.id);
        return (
          <button
            key={choice.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(toggle(selected, choice.id))}
            className={`${PLAIN_CHIP} ${on ? 'border-[var(--coral-line)] bg-[var(--coral-soft)] font-semibold text-[var(--coral-ink)]' : 'border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--hover)]'}`}
          >
            {choice.label}
          </button>
        );
      })}
    </div>
  );
}

function TagsEditor({ value, onChange, label }: { value: string[]; onChange: (next: string[]) => void; label: string }) {
  const [draft, setDraft] = useState('');
  const byId = useItemsStore((s) => s.byId);
  const known = useMemo(() => collectTags(Object.values(byId)), [byId]);
  const listId = `tags-${label.replace(/\W+/g, '-')}`;
  const add = () => {
    const tag = draft.trim().replace(/^#/, '');
    if (tag && !value.includes(tag)) onChange([...value, tag]);
    setDraft('');
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {value.map((tag) => (
        <span key={tag} className={CHIP}>
          {tag}
          <button type="button" aria-label={`Remove tag ${tag}`} onClick={() => onChange(value.filter((t) => t !== tag))} className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
            <X className="h-3 w-3" strokeWidth={2.4} aria-hidden="true" />
          </button>
        </span>
      ))}
      <input
        aria-label={`${label}: add a tag`}
        list={listId}
        value={draft}
        placeholder="Add a tag"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault();
            add();
          }
        }}
        onBlur={add}
        className={`${FIELD} w-32`}
      />
      <datalist id={listId}>
        {known.slice(0, 40).map((tag) => (
          <Select.Option key={tag} value={tag} />
        ))}
      </datalist>
    </div>
  );
}

function PlaceEditor({ value, onChange, label }: { value: unknown; onChange: (next: unknown) => void; label: string }) {
  const place = placeOf(value);
  const folder = useItemsStore((s) => (place.folder ? s.byId[place.folder] : undefined));
  const missing = place.folder !== '' && !folder;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        aria-label={`${label}: choose a folder`}
        onClick={() => useDestinationPickerStore.getState().requestChoose('Choose a folder', (id) => id !== '' && onChange({ folder: id, subtree: place.subtree }))}
        className={`${CHIP} outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]`}
      >
        {folder ? folder.name : place.folder === '' ? 'Choose a folder' : 'Folder missing'}
      </button>
      {missing ? <span className="rounded-md bg-[var(--paper-3)] px-1.5 py-0.5 text-xs text-[var(--ink-2)]">Folder missing: this rule matches nothing</span> : null}
      <label className="flex items-center gap-1.5 text-[13px] text-[var(--ink-2)]">
        <input type="checkbox" checked={place.subtree} onChange={(event) => onChange({ folder: place.folder, subtree: event.target.checked })} className="h-4 w-4 accent-[var(--coral)]" />
        Include subfolders
      </label>
    </div>
  );
}

/** Splits a size into the largest unit that gives a whole number or one decimal. */
function sizeParts(bytes: number): { amount: number; unit: (typeof SIZE_UNITS)[number] } {
  const unit = [...SIZE_UNITS].reverse().find((u) => bytes >= u.factor) ?? SIZE_UNITS[0];
  return { amount: Math.round((bytes / unit.factor) * 10) / 10, unit };
}

function SizeInput({ bytes, onChange, label }: { bytes: number; onChange: (bytes: number) => void; label: string }) {
  const { amount, unit } = sizeParts(bytes);
  return (
    <span className="flex items-center gap-1">
      <input aria-label={`${label}: amount`} type="number" min={0} value={amount} onChange={(event) => onChange(Math.max(0, Math.round(Number(event.target.value) * unit.factor)))} className={`${FIELD} w-20`} />
      <Select
        aria-label={`${label}: unit`}
        value={unit.label}
        onChange={(v) => onChange(Math.round(amount * (SIZE_UNITS.find((u) => u.label === v)?.factor ?? unit.factor)))}
        className={FIELD}
      >
        {SIZE_UNITS.map((u) => (
          <Select.Option key={u.label} value={u.label}>
            {u.label}
          </Select.Option>
        ))}
      </Select>
    </span>
  );
}

export function ValueEditor({ kind, value, onChange, label }: EditorProps) {
  const names = usePeopleStore((s) => s.names);
  switch (kind) {
    case 'none':
      return null;
    case 'kinds':
      return <ChoiceChips label={label} choices={KIND_CHOICES.map((id) => ({ id, label: id }))} selected={stringsOf(value)} onChange={onChange} />;
    case 'text':
    case 'words':
      return <input aria-label={label} value={textOf(value)} placeholder={kind === 'words' ? 'Words to find' : 'Text'} onChange={(event) => onChange(event.target.value)} className={`${FIELD} w-56`} />;
    case 'tags':
      return <TagsEditor label={label} value={stringsOf(value)} onChange={onChange} />;
    case 'people':
      return (
        <ChoiceChips
          label={label}
          choices={[{ id: 'me', label: 'Me' }, ...Object.entries(names).map(([id, name]) => ({ id, label: name }))]}
          selected={stringsOf(value)}
          onChange={onChange}
        />
      );
    case 'duration': {
      const d = durationOf(value);
      return (
        <span className="flex items-center gap-1">
          <input aria-label={`${label}: number`} type="number" min={1} max={3650} value={d.n} onChange={(event) => onChange({ n: Math.max(1, Math.min(3650, Number(event.target.value) || 1)), unit: d.unit })} className={`${FIELD} w-20`} />
          <Select aria-label={`${label}: unit`} value={d.unit} onChange={(v) => onChange({ n: d.n, unit: v as SmartDurationUnit })} className={FIELD}>
            {SMART_DURATION_UNITS.map((unit) => (
              <Select.Option key={unit} value={unit}>
                {unit}
              </Select.Option>
            ))}
          </Select>
        </span>
      );
    }
    case 'date':
      return <input aria-label={label} type="date" value={dateOf(value)} onChange={(event) => onChange({ date: event.target.value })} className={FIELD} />;
    case 'daterange': {
      const r = rangeOf(value);
      return (
        <span className="flex items-center gap-1.5">
          <input aria-label={`${label}: from`} type="date" value={r.from} onChange={(event) => onChange({ from: event.target.value, to: r.to < event.target.value ? event.target.value : r.to })} className={FIELD} />
          <span className="text-sm text-[var(--ink-2)]">and</span>
          <input aria-label={`${label}: to`} type="date" value={r.to} min={r.from} onChange={(event) => onChange({ from: r.from, to: event.target.value })} className={FIELD} />
        </span>
      );
    }
    case 'bytes':
      return <SizeInput label={label} bytes={bytesOf(value)} onChange={onChange} />;
    case 'bytesrange': {
      const r = bytesRangeOf(value);
      return (
        <span className="flex items-center gap-1.5">
          <SizeInput label={`${label}: at least`} bytes={r.min} onChange={(min) => onChange({ min, max: Math.max(min, r.max) })} />
          <span className="text-sm text-[var(--ink-2)]">and</span>
          <SizeInput label={`${label}: at most`} bytes={r.max} onChange={(max) => onChange({ min: Math.min(r.min, max), max })} />
        </span>
      );
    }
    case 'bool':
      return (
        <Select aria-label={label} value={value === false ? 'no' : 'yes'} onChange={(v) => onChange(v === 'yes')} className={FIELD}>
          <Select.Option value="yes">yes</Select.Option>
          <Select.Option value="no">no</Select.Option>
        </Select>
      );
    case 'place':
      return <PlaceEditor label={label} value={value} onChange={onChange} />;
    case 'geo':
      return <GeoEditor label={label} value={value} onChange={onChange} />;
    case 'bases':
      return <BasesEditor label={label} value={stringsOf(value)} onChange={onChange} />;
  }
}

/** The bases of the workspace as chips, for the "Base is" rule of a records smart folder. */
function BasesEditor({ label, value, onChange }: { label: string; value: string[]; onChange: (next: string[]) => void }) {
  const byId = useItemsStore((s) => s.byId);
  const choices = useMemo(
    () =>
      Object.values(byId)
        .filter((item) => item.type === 'base' && !item.deleted && !item.hidden)
        .map((item) => ({ id: item.id, label: item.name.replace(/\.dbase$/i, '') }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [byId],
  );
  if (choices.length === 0) return <span className="text-[13px] text-[var(--ink-2)]">No bases yet</span>;
  return <ChoiceChips label={label} choices={choices} selected={value} onChange={onChange} />;
}
