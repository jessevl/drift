/**
 * @file forms.test.ts
 * @description Tests of the shared form rules: prefilled answers from a link (options by name or id, several options, numbers, dates, checkboxes, members; unasked fields and text that does not fit are ignored), defaults, and the cells a submission sends (hidden-by-condition questions left out, required ones checked).
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { collectAnswers, defaultAnswers, prefillAnswers, type FormFieldConfig } from './forms';
import type { FieldDef } from './types';

const fields: Record<string, FieldDef> = {
  f_kind: { id: 'f_kind', name: 'Kind', type: 'select', config: { options: [{ id: 'k_bug', name: 'Bug' }, { id: 'k_idea', name: 'Idea' }] } },
  f_tags: { id: 'f_tags', name: 'Tags', type: 'multiSelect', config: { options: [{ id: 't1', name: 'Red' }, { id: 't2', name: 'Blue' }] } },
  f_qty: { id: 'f_qty', name: 'Qty', type: 'number', config: {} },
  f_due: { id: 'f_due', name: 'Due', type: 'date', config: {} },
  f_ok: { id: 'f_ok', name: 'OK', type: 'checkbox', config: {} },
  f_who: { id: 'f_who', name: 'Who', type: 'member', config: {} },
  f_src: { id: 'f_src', name: 'Source', type: 'text', config: {} },
  f_why: { id: 'f_why', name: 'Why', type: 'text', config: {} },
};
const questions: FormFieldConfig[] = Object.keys(fields).filter((id) => id !== 'f_why').map((id) => ({ id }));

describe('prefilled answers', () => {
  it('reads the link like pasted cells, for the questions the form asks', () => {
    const search = '?prefill_f_kind=idea&prefill_f_tags=Red,t2&prefill_f_qty=3&prefill_f_due=2026-11-13&prefill_f_ok=yes&prefill_f_who=u123&prefill_f_src=newsletter&prefill_f_why=nope&other=1';
    expect(prefillAnswers(search, questions, (id) => fields[id])).toEqual({
      f_kind: 'k_idea',
      f_tags: ['t1', 't2'],
      f_qty: 3,
      f_due: '2026-11-13',
      f_ok: true,
      f_who: 'u123',
      f_src: 'newsletter',
    });
  });

  it('ignores text that does not fit the field', () => {
    expect(prefillAnswers('?prefill_f_kind=Feature&prefill_f_qty=lots&prefill_f_who=../x', questions, (id) => fields[id])).toEqual({});
  });
});

describe('submissions', () => {
  const asked: FormFieldConfig[] = [
    { id: 'f_kind', required: true },
    { id: 'f_why', required: true, showIf: { field: 'f_kind', op: 'is', value: 'k_bug' } },
    { id: 'f_src', hidden: true, default: 'web' },
  ];
  const nameOf = (id: string) => fields[id]?.name ?? id;

  it('starts from the defaults', () => {
    expect(defaultAnswers(asked)).toEqual({ f_src: 'web' });
  });

  it('names the first required question left empty, a conditional one only while it shows', () => {
    expect(collectAnswers(asked, {}, nameOf)).toEqual({ missing: 'Kind' });
    expect(collectAnswers(asked, { f_kind: 'k_bug' }, nameOf)).toEqual({ missing: 'Why' });
    expect(collectAnswers(asked, { f_kind: 'k_idea', f_why: 'dropped', f_src: 'web' }, nameOf)).toEqual({ cells: { f_kind: 'k_idea', f_src: 'web' } });
  });
});
