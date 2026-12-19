/**
 * @file forms.ts
 * @description The pure rules of a form, shared by the form view inside the app and the public form page: a question's settings, whether a conditional question shows, the answers a link prefills (`?prefill_<fieldId>=...`), and the answers a submission sends (shown questions only, required ones checked). The server checks the same rules again (backend/internal/bases/forms.go).
 * Used by: the form view (features/bases/views), the public form page (src/share).
 */
import { parseCellText } from './format';
import type { CellValue, FieldDef } from './types';

export interface FormRule {
  field: string;
  op: 'is' | 'isNot' | 'filled' | 'empty';
  value?: unknown;
}

export interface FormFieldConfig {
  id: string;
  required?: boolean;
  help?: string;
  /** A default value a new submission starts with. */
  default?: unknown;
  /** Not shown: the answer comes from the default or the link (`?prefill_<fieldId>=`). */
  hidden?: boolean;
  /** Shown only while another answer matches (conditional show). */
  showIf?: FormRule;
}

/** The query parameter that prefills a question: `prefill_<fieldId>`. */
export const PREFILL_PREFIX = 'prefill_';

export const isEmptyAnswer = (v: unknown): boolean => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** Whether a conditional-show rule of a form question holds for the answers so far. */
export function showQuestion(q: FormFieldConfig, answers: Record<string, unknown>): boolean {
  const rule = q.showIf;
  if (!rule || !rule.field) return true;
  const v = answers[rule.field];
  const empty = isEmptyAnswer(v);
  switch (rule.op) {
    case 'filled':
      return !empty;
    case 'empty':
      return empty;
    case 'isNot':
      return Array.isArray(v) ? !v.includes(rule.value) : v !== rule.value;
    default:
      return Array.isArray(v) ? v.includes(rule.value) : v === rule.value;
  }
}

/** The answers a question starts with: its default. */
export function defaultAnswers(questions: readonly FormFieldConfig[]): Record<string, CellValue> {
  const out: Record<string, CellValue> = {};
  for (const q of questions) if (!isEmptyAnswer(q.default)) out[q.id] = q.default;
  return out;
}

/**
 * The answers a link prefills, read from its query string: `prefill_<fieldId>=<text>` for a question the form asks, the
 * text read like a pasted cell (an option by name or id, several separated by commas, numbers, ISO dates, yes/no). Member
 * questions take ids. Text that does not fit the field, and fields the form does not ask, are ignored.
 */
export function prefillAnswers(search: string, questions: readonly FormFieldConfig[], fieldOf: (id: string) => FieldDef | undefined): Record<string, CellValue> {
  const params = new URLSearchParams(search);
  const asked = new Set(questions.map((q) => q.id));
  const out: Record<string, CellValue> = {};
  for (const [key, text] of params) {
    if (!key.startsWith(PREFILL_PREFIX)) continue;
    const id = key.slice(PREFILL_PREFIX.length);
    const field = asked.has(id) ? fieldOf(id) : undefined;
    if (!field) continue;
    if (field.type === 'member') {
      const ids = text.split(',').map((x) => x.trim()).filter((x) => /^[A-Za-z0-9]{1,40}$/.test(x));
      if (ids.length > 0) out[id] = field.config.multiple === true ? ids : (ids[0] ?? null);
      continue;
    }
    const parsed = parseCellText(field, text);
    if (parsed.ok && !isEmptyAnswer(parsed.value)) out[id] = parsed.value;
  }
  return out;
}

/** The cells a submission sends (answers to shown questions only), or the name of the first required question left empty. */
export function collectAnswers(questions: readonly FormFieldConfig[], answers: Record<string, CellValue>, nameOf: (id: string) => string): { cells: Record<string, CellValue> } | { missing: string } {
  const cells: Record<string, CellValue> = {};
  for (const q of questions) {
    if (!showQuestion(q, answers)) continue;
    const v = answers[q.id];
    if (isEmptyAnswer(v)) {
      if (q.required) return { missing: nameOf(q.id) };
      continue;
    }
    cells[q.id] = v;
  }
  return { cells };
}
