/**
 * @file FormView.tsx
 * @description The form view: the builder (FormBuilder) and the form itself, which a signed-in member fills out to add a row. Answers start from the defaults and from the address (`?prefill_<fieldId>=`); hidden questions take only those. A submission goes to the form endpoint, which checks it against the questions; offline it is queued as a normal new row. Afterwards the form shows its thank-you message with "Submit another response", or takes the member to the page it names. Attachment questions upload through the asset queue, held to the form's file size. A public link to the form (no sign-in) is made in the builder and served by the share bundle.
 * Used by: the base view.
 */
import { useMemo, useState } from 'react';
import { useRouter } from '@tanstack/react-router';
import { CheckCircle2 } from '@/items/icons/lucide';
import { submitForm } from '@/api/baseRowsApi';
import { toastError } from '@frameer/components';
import { collectAnswers, defaultAnswers, prefillAnswers, showQuestion } from '@/items/bases/forms';
import type { CellValue } from '@/items/bases/types';
import { hrefOf } from '@/items/hrefs';
import { storeServerRows } from '@/sync/bases/baseRows';
import { useBaseRowsStore } from '@/stores/baseRowsStore';
import { AttachmentInput } from '../fields/AttachmentInput';
import { FieldInput } from '../fields/FieldInput';
import { FormBuilder } from './FormBuilder';
import type { ViewSurfaceProps } from './types';
import { formConfig, type FormConfig } from './viewConfig';

const BUTTON = 'h-8 rounded-md border border-[var(--line-2)] px-3 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]';
const PRIMARY = 'h-9 rounded-md bg-[var(--color-button-primary-bg)] px-4 text-[13px] font-medium text-[var(--color-button-primary-text)] hover:bg-[var(--color-button-primary-bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-50';

interface Props extends ViewSurfaceProps {
  baseId: string;
  workspace: string;
}

export function FormView(props: Props) {
  const { doc, view, readOnly, update, actions, baseId, workspace, onExpand } = props;
  const router = useRouter();
  const form = useMemo(() => formConfig(doc, view), [doc, view]);
  const startAnswers = (f: FormConfig): Record<string, CellValue> => ({ ...defaultAnswers(f.fields), ...prefillAnswers(window.location.search, f.fields, (id) => doc.fields[id]) });
  const [editing, setEditing] = useState(false);
  const [answers, setAnswers] = useState<Record<string, CellValue>>(() => startAnswers(form));
  const [error, setError] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Bumped when the answers reset, so the text inputs start empty again. */
  const [epoch, setEpoch] = useState(0);

  const reset = () => {
    setAnswers(startAnswers(form));
    setEpoch((n) => n + 1);
    setError('');
  };

  const submit = async () => {
    setError('');
    const collected = collectAnswers(form.fields, answers, (id) => doc.fields[id]?.name ?? 'A question');
    if ('missing' in collected) return setError(`${collected.missing} is required.`);
    const { cells } = collected;
    setBusy(true);
    try {
      let sentId = '';
      let viaServer = false;
      if (navigator.onLine) {
        try {
          const row = await submitForm(baseId, view.id, cells);
          await storeServerRows(baseId, workspace, [row]);
          await useBaseRowsStore.getState().applyChanged({ base: baseId, ids: [row.id] });
          sentId = row.id;
          viaServer = true;
        } catch (e) {
          // A form the server does not know yet (its view is still being saved) is sent as an ordinary new row.
          if ((e as { status?: number }).status !== 404) throw e;
        }
      }
      if (!viaServer) sentId = (await actions.addRow(cells))?.id ?? '';
      reset();
      if (form.redirectPage) {
        router.history.push(hrefOf({ id: form.redirectPage, type: 'page' }));
        return;
      }
      setSent(sentId);
    } catch (e) {
      const message = e instanceof Error ? e.message : 'The form could not be sent';
      setError(message);
      toastError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-[var(--paper-2)] p-4" data-testid="form-view">
      <div className="mx-auto flex max-w-2xl flex-col gap-3">
        {!readOnly ? (
          <div role="group" aria-label="Form mode" className="flex w-fit rounded-lg border border-[var(--line-2)] bg-[var(--paper)] p-0.5">
            {[
              { id: false, label: 'Fill out' },
              { id: true, label: 'Edit form' },
            ].map((m) => (
              <button key={m.label} type="button" aria-pressed={editing === m.id} onClick={() => setEditing(m.id)} className={`h-7 rounded-md px-3 text-[13px] ${editing === m.id ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'text-[var(--ink-2)] hover:bg-[var(--hover)]'}`}>
                {m.label}
              </button>
            ))}
          </div>
        ) : null}

        {editing ? (
          <FormBuilder doc={doc} view={view} baseId={baseId} update={update} />
        ) : sent !== null ? (
          <section role="status" data-testid="form-sent" className="flex flex-col items-start gap-3 rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] p-5">
            <p className="flex items-center gap-2 text-[15px] font-medium text-[var(--ink)]">
              <CheckCircle2 className="h-5 w-5 text-[var(--coral)]" aria-hidden="true" /> {form.thanks || 'Response recorded.'}
            </p>
            <div className="flex gap-2">
              {form.submitAnother ? (
                <button type="button" onClick={() => setSent(null)} className={BUTTON} data-testid="form-again">
                  Submit another response
                </button>
              ) : null}
              {sent ? (
                <button type="button" onClick={() => onExpand(sent)} className={BUTTON}>
                  Open the row
                </button>
              ) : null}
            </div>
          </section>
        ) : (
          <form
            aria-label={form.title || view.name}
            data-testid="form-fill"
            className="flex flex-col gap-4 rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] p-5"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <header>
              <h2 className="text-[19px] font-semibold text-[var(--ink)]">{form.title || view.name}</h2>
              {form.description ? <p className="mt-1 whitespace-pre-line text-[13px] text-[var(--ink-2)]">{form.description}</p> : null}
            </header>
            {form.fields.length === 0 ? <p className="text-sm text-[var(--ink-2)]">This form has no questions. Use Edit form to add some.</p> : null}
            {form.fields.map((q) => {
              const field = doc.fields[q.id];
              if (!field || q.hidden || !showQuestion(q, answers)) return null;
              const onChange = (v: CellValue) => setAnswers((a) => ({ ...a, [q.id]: v }));
              return (
                <div key={q.id} className="flex flex-col gap-1" data-testid="form-question">
                  <span className="text-[13px] font-medium text-[var(--ink)]" id={`q-${q.id}`}>
                    {field.name}
                    {q.required ? <span className="text-[var(--coral-ink)]"> *</span> : null}
                  </span>
                  {q.help ? <span className="text-xs text-[var(--ink-2)]">{q.help}</span> : null}
                  {field.type === 'attachment' ? (
                    <AttachmentInput key={`${q.id}-${epoch}`} label={field.name} value={answers[q.id]} maxBytes={form.maxFileSize} onChange={onChange} />
                  ) : (
                    <FieldInput key={`${q.id}-${epoch}`} field={field} value={answers[q.id]} onChange={onChange} />
                  )}
                </div>
              );
            })}
            {error ? (
              <p role="alert" className="text-[13px] text-[var(--color-danger-fg)]">
                {error}
              </p>
            ) : null}
            <div className="flex gap-2">
              <button type="submit" disabled={busy || form.fields.length === 0} className={PRIMARY}>
                {form.submitText}
              </button>
              <button type="button" onClick={reset} className={BUTTON}>
                Clear
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
