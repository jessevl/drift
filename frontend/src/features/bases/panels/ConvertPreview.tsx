/**
 * @file ConvertPreview.tsx
 * @description What changing a field's type does, before it happens: the server's dry run says how many cells convert, stay as they are or do not fit (their text is kept), with a few before and after values; "Convert field" applies it.
 * Used by: the field panel (a field's Type section).
 *
 * Offline or on an error the preview cannot be had; the person may still change the type on this device only, which keeps every cell's value as it is.
 */
import { useEffect, useState } from 'react';
import { convertField, type ConvertResult, type ConvertSample } from '@/api/baseFieldsApi';
import type { CellValue, FieldType } from '@/items/bases/types';

/** The server's message when there is one. */
function errorText(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'The conversion could not be previewed.';
}

const PRIMARY = 'h-8 rounded-md bg-[var(--coral-strong)] px-3 text-[13px] font-medium text-white hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-50';
const SECONDARY = 'h-8 rounded-md border border-[var(--line-2)] px-3 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]';

function show(value: CellValue): string {
  if (value === null || value === undefined) return 'empty';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(String).join(', ');
  return JSON.stringify(value);
}

function Sample({ sample }: { sample: ConvertSample }) {
  return (
    <li className="flex items-baseline gap-1.5 truncate text-xs" data-testid="convert-sample">
      <span className="truncate text-[var(--ink-2)]">{show(sample.before)}</span>
      <span aria-hidden="true">→</span>
      {sample.status === 'failed' ? (
        <span className="truncate italic text-[var(--ink-3)]">{sample.kept ?? ''} (kept as text)</span>
      ) : (
        <span className="truncate text-[var(--ink)]">{show(sample.after)}</span>
      )}
    </li>
  );
}

interface Props {
  baseId: string;
  fieldId: string;
  to: FieldType;
  /** The type's label, for the sentence. */
  toLabel: string;
  /** The server rewrote the cells and saved the field; the caller refreshes the document. */
  onApplied: () => void;
  /** Change the type on this device without a conversion (the preview was not available). */
  onChangeAnyway: () => void;
  onCancel: () => void;
}

export function ConvertPreview({ baseId, fieldId, to, toLabel, onApplied, onChangeAnyway, onCancel }: Props) {
  const [preview, setPreview] = useState<ConvertResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    convertField(baseId, fieldId, to, false).then(
      (result) => current && setPreview(result),
      (err: unknown) => current && setError(errorText(err)),
    );
    return () => {
      current = false;
    };
  }, [baseId, fieldId, to]);

  const apply = () => {
    setBusy(true);
    convertField(baseId, fieldId, to, true).then(
      () => onApplied(),
      (err: unknown) => {
        setError(errorText(err));
        setBusy(false);
      },
    );
  };

  return (
    <div className="flex flex-col gap-2 rounded-md border border-[var(--line-2)] bg-[var(--paper-2)] p-2.5" data-testid="convert-preview" role="group" aria-label={`Convert to ${toLabel}`}>
      {error ? (
        <>
          <p role="alert" className="text-xs text-[var(--color-danger-fg)]">
            {error || 'The conversion could not be previewed.'}
          </p>
          <p className="text-xs text-[var(--ink-2)]">You can still change the type on this device. Every cell keeps its value as it is.</p>
          <div className="flex gap-2">
            <button type="button" onClick={onChangeAnyway} className={SECONDARY}>
              Change type only
            </button>
            <button type="button" onClick={onCancel} className={SECONDARY}>
              Cancel
            </button>
          </div>
        </>
      ) : !preview ? (
        <p role="status" className="text-xs text-[var(--ink-2)]">
          Checking the cells…
        </p>
      ) : (
        <>
          <p role="status" className="text-[13px] text-[var(--ink)]" data-testid="convert-counts">
            Converting to {toLabel}: {preview.converted.toLocaleString()} {preview.converted === 1 ? 'cell converts' : 'cells convert'}, {preview.unchanged.toLocaleString()} stay as they are, {preview.failed.toLocaleString()} {preview.failed === 1 ? 'does not fit' : 'do not fit'}.
          </p>
          {preview.failed > 0 ? <p className="text-xs text-[var(--ink-2)]">Cells that do not fit are cleared, and their text is kept beside them in muted type. Converting back restores it.</p> : null}
          {preview.newOptions.length > 0 ? <p className="text-xs text-[var(--ink-2)]">Creates {preview.newOptions.length.toLocaleString()} {preview.newOptions.length === 1 ? 'option' : 'options'}: {preview.newOptions.slice(0, 6).join(', ')}{preview.newOptions.length > 6 ? '…' : ''}</p> : null}
          {preview.samples.length > 0 ? (
            <ul className="flex flex-col gap-0.5" aria-label="Examples">
              {preview.samples.map((s) => (
                <Sample key={`${s.row}-${s.status}`} sample={s} />
              ))}
            </ul>
          ) : null}
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={apply} className={PRIMARY} data-testid="convert-apply">
              {busy ? 'Converting…' : 'Convert field'}
            </button>
            <button type="button" disabled={busy} onClick={onCancel} className={SECONDARY}>
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  );
}
