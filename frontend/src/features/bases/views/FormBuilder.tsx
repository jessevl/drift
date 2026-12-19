/**
 * @file FormBuilder.tsx
 * @description The builder of a form view: title, description, button text, the thank-you message, "Submit another", the page a member goes to after sending, the cap per attached file; the questions (order, required, hidden and filled from the link, help text, a default value, a "show only if" rule, the `?prefill_` parameter that fills it); and the public link.
 * Used by: the form view.
 */
import { lazy, Suspense, useState } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from '@/items/icons/lucide';
import { Select } from '@frameer/components/ui';
import { PREFILL_PREFIX, type FormFieldConfig } from '@/items/bases/forms';
import { liveFields, type BaseDoc, type CellValue, type ViewDef } from '@/items/bases/types';
import { baseName } from '@/items/registry';
import { useItemsStore } from '@/stores/itemsStore';
import { setViewConfig } from '../docOps';
import { CONTROL } from '../fields/controls';
import { FieldInput } from '../fields/FieldInput';
import { FormLinks } from './FormLinks';
import { formConfig, isAskable, isPublicAskable, MAX_FORM_FILE_SIZE, type FormConfig } from './viewConfig';

const ItemPicker = lazy(() => import('@/items/ItemPicker').then((m) => ({ default: m.ItemPicker })));

const BUTTON = 'h-8 rounded-md border border-[var(--line-2)] px-3 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]';
const MB = 1024 * 1024;

interface Props {
  doc: BaseDoc;
  view: ViewDef;
  baseId: string;
  update: (change: (doc: BaseDoc) => BaseDoc) => void;
}

export function FormBuilder({ doc, view, baseId, update }: Props) {
  const form = formConfig(doc, view);
  const [picking, setPicking] = useState(false);
  const redirect = useItemsStore((s) => (form.redirectPage ? s.byId[form.redirectPage] : undefined));
  const save = (patch: Partial<FormConfig>) => update((d) => setViewConfig(d, view.id, patch));
  const patchQuestion = (id: string, patch: Partial<FormFieldConfig>) => save({ fields: form.fields.map((q) => (q.id === id ? { ...q, ...patch } : q)) });
  const swap = (i: number, to: number) => {
    const next = [...form.fields];
    const a = next[i];
    const b = next[to];
    if (!a || !b) return;
    next[i] = b;
    next[to] = a;
    save({ fields: next });
  };
  const unasked = liveFields(doc).filter((f) => isAskable(f) && !form.fields.some((q) => q.id === f.id));
  const skipped = form.fields.flatMap((q) => {
    const f = doc.fields[q.id];
    return f && !isPublicAskable(f) ? [f.name] : [];
  });
  const asksFiles = form.fields.some((q) => doc.fields[q.id]?.type === 'attachment');

  return (
    <section aria-label="Form builder" data-testid="form-builder" className="flex flex-col gap-3 rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] p-4">
      <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
        Form title
        <input value={form.title} onChange={(e) => save({ title: e.target.value })} placeholder={view.name} className={`${CONTROL} h-9`} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
        Description
        <textarea value={form.description} onChange={(e) => save({ description: e.target.value })} rows={2} className={`${CONTROL} py-1`} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
        Submit button text
        <input value={form.submitText} onChange={(e) => save({ submitText: e.target.value })} className={`${CONTROL} h-8`} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
        Thank-you message
        <textarea value={form.thanks} onChange={(e) => save({ thanks: e.target.value })} rows={2} placeholder="Response recorded." className={`${CONTROL} py-1`} />
      </label>
      <label className="flex items-center gap-2 text-[13px] text-[var(--ink)]">
        <input type="checkbox" checked={form.submitAnother} onChange={(e) => save({ submitAnother: e.target.checked })} /> Offer “Submit another response”
      </label>
      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-2)]">
        <span>After sending, members go to</span>
        <button type="button" onClick={() => setPicking(true)} className={BUTTON} data-testid="form-redirect">
          {form.redirectPage ? (redirect ? baseName(redirect) : 'a page') : 'Stay on the form'}
        </button>
        {form.redirectPage ? (
          <button type="button" onClick={() => save({ redirectPage: '' })} className="h-8 rounded-md px-2 text-[13px] text-[var(--ink-2)] hover:bg-[var(--hover)]">
            Stay on the form
          </button>
        ) : null}
      </div>
      {picking ? (
        <Suspense fallback={null}>
          <ItemPicker title="Go to a page after sending" types={['page'] as const} creatable={false} onClose={() => setPicking(false)} onPick={(item) => { setPicking(false); save({ redirectPage: item.id }); }} />
        </Suspense>
      ) : null}
      {asksFiles ? (
        <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
          Largest file, in MB
          <input
            type="number"
            min={1}
            max={MAX_FORM_FILE_SIZE / MB}
            defaultValue={Math.round(form.maxFileSize / MB)}
            onBlur={(e) => {
              const n = Math.round(Number(e.target.value));
              if (Number.isFinite(n) && n > 0) save({ maxFileSize: Math.min(n, MAX_FORM_FILE_SIZE / MB) * MB });
            }}
            className={`${CONTROL} h-8 w-28`}
          />
        </label>
      ) : null}
      <ol className="flex flex-col gap-2">
        {form.fields.map((q, i) => {
          const field = doc.fields[q.id];
          if (!field) return null;
          const others = form.fields.slice(0, i).map((x) => doc.fields[x.id]).filter((f) => f !== undefined);
          return (
            <li key={q.id} data-testid="form-question-editor" className="flex flex-col gap-2 rounded-lg border border-[var(--line)] p-3">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--ink)]">{field.name}</span>
                <label className="flex items-center gap-1 text-xs text-[var(--ink-2)]">
                  <input type="checkbox" checked={q.required === true} onChange={(e) => patchQuestion(q.id, { required: e.target.checked })} /> Required
                </label>
                <label className="flex items-center gap-1 text-xs text-[var(--ink-2)]">
                  <input type="checkbox" checked={q.hidden === true} onChange={(e) => patchQuestion(q.id, { hidden: e.target.checked })} /> Hidden
                </label>
                <button type="button" aria-label={`Move ${field.name} up`} disabled={i === 0} onClick={() => swap(i, i - 1)} className="flex h-7 w-7 items-center justify-center rounded hover:bg-[var(--hover)] disabled:opacity-30">
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </button>
                <button type="button" aria-label={`Move ${field.name} down`} disabled={i === form.fields.length - 1} onClick={() => swap(i, i + 1)} className="flex h-7 w-7 items-center justify-center rounded hover:bg-[var(--hover)] disabled:opacity-30">
                  <ArrowDown className="h-4 w-4" aria-hidden="true" />
                </button>
                <button type="button" aria-label={`Remove ${field.name} from the form`} onClick={() => save({ fields: form.fields.filter((x) => x.id !== q.id) })} className="flex h-7 w-7 items-center justify-center rounded text-[var(--ink-2)] hover:bg-[var(--hover)]">
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <input aria-label={`Help text for ${field.name}`} value={q.help ?? ''} onChange={(e) => patchQuestion(q.id, { help: e.target.value })} placeholder="Help text (optional)" className={`${CONTROL} h-8`} />
              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-2)]">
                <span>Show only if</span>
                <Select aria-label={`Show ${field.name} only if`} value={q.showIf?.field ?? ''} onChange={(v) => patchQuestion(q.id, { showIf: v ? { field: v, op: q.showIf?.op ?? 'filled', value: q.showIf?.value } : undefined })} className={`${CONTROL} h-8 w-40`}>
                  <Select.Option value="">always</Select.Option>
                  {others.map((f) => (
                    <Select.Option key={f.id} value={f.id}>
                      {f.name}
                    </Select.Option>
                  ))}
                </Select>
                {q.showIf ? (
                  <>
                    <Select aria-label="Condition" value={q.showIf.op} onChange={(v) => patchQuestion(q.id, { showIf: { ...q.showIf, field: q.showIf?.field ?? '', op: v as 'is' | 'isNot' | 'filled' | 'empty' } })} className={`${CONTROL} h-8 w-28`}>
                      <Select.Option value="filled">is filled</Select.Option>
                      <Select.Option value="empty">is empty</Select.Option>
                      <Select.Option value="is">is</Select.Option>
                      <Select.Option value="isNot">is not</Select.Option>
                    </Select>
                    {q.showIf.op === 'is' || q.showIf.op === 'isNot' ? (
                      <Select aria-label="Value" value={typeof q.showIf.value === 'string' ? q.showIf.value : ''} onChange={(v) => patchQuestion(q.id, { showIf: { ...q.showIf, field: q.showIf?.field ?? '', op: q.showIf?.op ?? 'is', value: v } })} className={`${CONTROL} h-8 w-36`}>
                        <Select.Option value="">Choose…</Select.Option>
                        {(doc.fields[q.showIf.field]?.config.options ?? []).map((o) => (
                          <Select.Option key={o.id} value={o.id}>
                            {o.name}
                          </Select.Option>
                        ))}
                      </Select>
                    ) : null}
                  </>
                ) : null}
              </div>
              {field.type !== 'attachment' ? (
                <div className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
                  Default value
                  <FieldInput key={`${q.id}-${JSON.stringify(q.default ?? null)}`} field={field} value={q.default as CellValue} onChange={(v) => patchQuestion(q.id, { default: v })} />
                </div>
              ) : null}
              <p className="text-xs text-[var(--ink-3)]">
                Fill from the link with <code className="text-[var(--ink-2)]">?{PREFILL_PREFIX}{q.id}=</code>
              </p>
            </li>
          );
        })}
      </ol>
      {unasked.length > 0 ? (
        <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
          Add a question
          <Select aria-label="Add a question" value="" onChange={(v) => v && save({ fields: [...form.fields, { id: v }] })} className={`${CONTROL} h-8 w-60`}>
            <Select.Option value="">Choose a field…</Select.Option>
            {unasked.map((f) => (
              <Select.Option key={f.id} value={f.id}>
                {f.name}
              </Select.Option>
            ))}
          </Select>
        </label>
      ) : null}
      <FormLinks baseId={baseId} viewId={view.id} skipped={skipped} />
    </section>
  );
}
