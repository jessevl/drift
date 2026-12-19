/**
 * @file FormInputs.tsx
 * @description The input of one question of a public form, in plain HTML controls (the app's field inputs belong to the editor bundle): text, long text, numbers, a checkbox, options as radio buttons or checkboxes, a date (with a time when the field keeps one), and files, each uploaded through the form link as soon as it is picked.
 * Used by: the public form page.
 */
import { useState } from 'react';
import { Paperclip, X } from '@/items/icons/lucide';
import { formatBytes } from '@/lib/format';
import { uploadFormFile, type FormFileRef, type PublicQuestion } from './publicApi';

const INPUT = 'h-10 w-full rounded-lg border border-[var(--line-2)] bg-[var(--paper)] px-3 text-sm text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';
const TEXT_TYPES: Partial<Record<PublicQuestion['type'], string>> = { url: 'url', email: 'email', phone: 'tel' };

interface Props {
  q: PublicQuestion;
  value: unknown;
  onChange: (value: unknown) => void;
  token: string;
  maxFileSize: number;
  /** The id of the question's label, for aria-labelledby. */
  labelId: string;
  /** Reports an upload in progress, so the page waits for it before sending. */
  onBusy: (busy: boolean) => void;
}

const asString = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

function filesOf(value: unknown): FormFileRef[] {
  return Array.isArray(value) ? value.filter((f): f is FormFileRef => typeof f === 'object' && f !== null && typeof (f as FormFileRef).blob === 'string') : [];
}

function FileInput({ q, value, onChange, token, maxFileSize, labelId, onBusy }: Props) {
  const files = filesOf(value);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const pick = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setProblem('');
    const big = Array.from(list).find((f) => f.size > maxFileSize);
    if (big) return setProblem(`${big.name} is larger than the ${formatBytes(maxFileSize)} this form accepts.`);
    setBusy(true);
    onBusy(true);
    try {
      const added: FormFileRef[] = [];
      for (const file of Array.from(list)) added.push(await uploadFormFile(token, file));
      onChange([...files, ...added]);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'The file could not be sent.');
    } finally {
      setBusy(false);
      onBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      {files.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {files.map((f) => (
            <li key={f.blob} className="flex items-center gap-2 rounded-lg border border-[var(--line)] px-3 py-1.5 text-sm text-[var(--ink)]">
              <Paperclip className="h-4 w-4 flex-shrink-0 text-[var(--ink-2)]" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="text-xs text-[var(--ink-2)]">{formatBytes(f.size)}</span>
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => { const rest = files.filter((x) => x.blob !== f.blob); onChange(rest.length > 0 ? rest : null); }} className="flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--hover)]">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <label className="flex h-10 w-fit cursor-pointer items-center gap-2 rounded-full border border-[var(--line-2)] px-4 text-sm text-[var(--ink)] focus-within:ring-2 focus-within:ring-[var(--focus-ring)] hover:bg-[var(--hover)]">
        <Paperclip className="h-4 w-4" aria-hidden="true" />
        {busy ? 'Uploading…' : 'Add a file'}
        <input type="file" multiple className="sr-only" aria-labelledby={labelId} disabled={busy} onChange={(e) => { void pick(e.target.files); e.target.value = ''; }} data-testid={`public-form-file-${q.id}`} />
      </label>
      {problem ? (
        <p role="alert" className="text-xs text-[var(--color-danger-fg)]">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

export function QuestionInput(props: Props) {
  const { q, value, onChange, labelId } = props;
  const text = (s: string) => onChange(s === '' ? null : s);
  switch (q.type) {
    case 'attachment':
      return <FileInput {...props} />;
    case 'checkbox':
      return <input type="checkbox" aria-labelledby={labelId} checked={value === true} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5" />;
    case 'select':
    case 'status':
      return (
        <div role="radiogroup" aria-labelledby={labelId} className="flex flex-col gap-1.5">
          {(q.options ?? []).map((o) => (
            <label key={o.id} className="flex items-center gap-2 text-sm text-[var(--ink)]">
              <input type="radio" name={q.id} checked={value === o.id} onChange={() => onChange(o.id)} /> {o.name}
            </label>
          ))}
          {!q.required && typeof value === 'string' ? (
            <button type="button" onClick={() => onChange(null)} className="w-fit text-xs text-[var(--ink-2)] underline">
              Clear the choice
            </button>
          ) : null}
        </div>
      );
    case 'multiSelect': {
      const picked = Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];
      return (
        <div role="group" aria-labelledby={labelId} className="flex flex-col gap-1.5">
          {(q.options ?? []).map((o) => (
            <label key={o.id} className="flex items-center gap-2 text-sm text-[var(--ink)]">
              <input
                type="checkbox"
                checked={picked.includes(o.id)}
                onChange={(e) => {
                  const next = e.target.checked ? [...picked, o.id] : picked.filter((x) => x !== o.id);
                  onChange(next.length > 0 ? next : null);
                }}
              />
              {o.name}
            </label>
          ))}
        </div>
      );
    }
    case 'date': {
      const raw = typeof value === 'string' ? value : typeof value === 'object' && value !== null ? asString((value as { start?: unknown }).start) : '';
      return <input type={q.time ? 'datetime-local' : 'date'} aria-labelledby={labelId} value={q.time ? raw.slice(0, 16) : raw.slice(0, 10)} onChange={(e) => text(e.target.value)} className={INPUT} />;
    }
    case 'number':
    case 'rating':
    case 'progress':
      return (
        <input
          type="number"
          inputMode="decimal"
          aria-labelledby={labelId}
          value={typeof value === 'number' ? value : ''}
          onChange={(e) => onChange(e.target.value === '' || !Number.isFinite(Number(e.target.value)) ? null : Number(e.target.value))}
          className={INPUT}
        />
      );
    case 'longText':
      return <textarea aria-labelledby={labelId} rows={4} value={asString(value)} maxLength={10_000} onChange={(e) => text(e.target.value)} className={`${INPUT} h-auto py-2`} />;
    default:
      return <input type={TEXT_TYPES[q.type] ?? 'text'} aria-labelledby={labelId} value={asString(value)} maxLength={10_000} onChange={(e) => text(e.target.value)} className={INPUT} />;
  }
}
