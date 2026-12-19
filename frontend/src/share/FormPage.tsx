/**
 * @file FormPage.tsx
 * @description The public page of a form link (`/f/<token>`): the form's title, description and questions (conditional ones appear while their rule holds; hidden ones take their default or the address's `?prefill_<fieldId>=`), files uploaded through the link as they are picked, a check of required answers before sending, then the thank-you message and, if the form offers it, "Submit another response". The visitor sees nothing of the base: the server answers a submission with `{ok: true}` only.
 * Used by: ShareApp.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import { CheckCircle2 } from '@/items/icons/lucide';
import { collectAnswers, defaultAnswers, prefillAnswers, showQuestion, type FormFieldConfig } from '@/items/bases/forms';
import type { FieldDef } from '@/items/bases/types';
import { PRIMARY, OUTLINED } from './buttons';
import { QuestionInput } from './FormInputs';
import { MessageCard, ShareFrame } from './ShareFrame';
import { PublicError, fetchForm, sendForm, type PublicForm, type PublicQuestion } from './publicApi';

/** A question as the shared form rules read it: its settings, and a field definition for prefilled text. */
const asConfig = (q: PublicQuestion): FormFieldConfig => ({ id: q.id, required: q.required, ...(q.hidden ? { hidden: true } : {}), ...(q.default !== undefined ? { default: q.default } : {}), ...(q.showIf ? { showIf: q.showIf } : {}) });
const asField = (q: PublicQuestion): FieldDef => ({ id: q.id, name: q.name, type: q.type, config: { ...(q.options ? { options: q.options } : {}), ...(q.time ? { time: true } : {}) } });

function Questions({ token, form }: { token: string; form: PublicForm }) {
  const configs = useMemo(() => form.questions.map(asConfig), [form]);
  const byId = useMemo(() => new Map(form.questions.map((q) => [q.id, q])), [form]);
  const start = () => ({ ...defaultAnswers(configs), ...prefillAnswers(window.location.search, configs, (id) => { const q = byId.get(id); return q ? asField(q) : undefined; }) });
  const [answers, setAnswers] = useState<Record<string, unknown>>(start);
  const [epoch, setEpoch] = useState(0);
  const [error, setError] = useState('');
  const [uploads, setUploads] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const baseId = useId();

  const submit = async () => {
    setError('');
    const collected = collectAnswers(configs, answers, (id) => byId.get(id)?.name ?? 'A question');
    if ('missing' in collected) return setError(`${collected.missing} is required.`);
    setBusy(true);
    try {
      await sendForm(token, collected.cells);
      setSent(true);
      setAnswers(start());
      setEpoch((n) => n + 1);
    } catch (e) {
      setError(e instanceof PublicError && e.unavailable ? 'This form no longer takes responses.' : e instanceof Error ? e.message : 'The response could not be sent.');
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <div role="status" data-testid="public-form-sent" className="flex flex-col items-start gap-4">
        <p className="flex items-center gap-2 text-[17px] font-medium text-[var(--ink)]">
          <CheckCircle2 className="h-6 w-6 text-[var(--coral)]" aria-hidden="true" /> {form.thanks || 'Thank you. Your response was sent.'}
        </p>
        {form.submitAnother ? (
          <button type="button" onClick={() => setSent(false)} className={OUTLINED}>
            Submit another response
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-5"
      data-testid="public-form"
      aria-label={form.title}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {form.questions.map((q) => {
        const config = asConfig(q);
        if (q.hidden || !showQuestion(config, answers)) return null;
        const labelId = `${baseId}-${q.id}`;
        return (
          <div key={q.id} className="flex flex-col gap-1.5" data-testid="public-form-question">
            <span id={labelId} className="text-sm font-medium text-[var(--ink)]">
              {q.name}
              {q.required ? <span className="text-[var(--coral-ink)]"> *</span> : null}
              {q.required ? <span className="sr-only"> (required)</span> : null}
            </span>
            {q.help ? <span className="text-xs text-[var(--ink-2)]">{q.help}</span> : null}
            <QuestionInput
              key={`${q.id}-${epoch}`}
              q={q}
              value={answers[q.id]}
              onChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))}
              token={token}
              maxFileSize={form.maxFileSize}
              labelId={labelId}
              onBusy={(on) => setUploads((n) => n + (on ? 1 : -1))}
            />
          </div>
        );
      })}
      {error ? (
        <p role="alert" className="text-sm text-[var(--color-danger-fg)]">
          {error}
        </p>
      ) : null}
      <button type="submit" disabled={busy || uploads > 0} className={`${PRIMARY} self-start`}>
        {form.submitText}
      </button>
    </form>
  );
}

export function FormPage({ token }: { token: string }) {
  const [form, setForm] = useState<PublicForm | 'gone' | 'failed' | null>(null);

  useEffect(() => {
    let live = true;
    fetchForm(token).then(
      (loaded) => {
        if (!live) return;
        document.title = `${loaded.title || 'Form'} · Drift`;
        setForm(loaded);
      },
      (error: unknown) => live && setForm(error instanceof PublicError && error.unavailable ? 'gone' : 'failed'),
    );
    return () => {
      live = false;
    };
  }, [token]);

  if (form === null) {
    return (
      <ShareFrame wide={false}>
        <p role="status" aria-busy="true" className="mt-24 text-center text-sm text-[var(--ink-2)]">
          Opening the form…
        </p>
      </ShareFrame>
    );
  }
  if (form === 'gone' || form === 'failed') {
    return (
      <ShareFrame wide={false}>
        <MessageCard title={form === 'gone' ? 'This form is no longer available' : 'Could not open the form'} testId="form-gone">
          {form === 'gone' ? 'The link was closed or it expired. Ask the person who sent it for a new one.' : 'Check your connection and try again.'}
        </MessageCard>
      </ShareFrame>
    );
  }
  return (
    <ShareFrame wide={false}>
      <div className="mt-8 rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--paper)] p-6 shadow-sm md:p-8">
        <h1 data-testid="public-form-title" className="text-[24px] font-semibold text-[var(--ink)]">
          {form.title || 'Form'}
        </h1>
        {form.description ? <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-[var(--ink-2)]">{form.description}</p> : null}
        <div className="mt-6">
          <Questions token={token} form={form} />
        </div>
      </div>
    </ShareFrame>
  );
}
