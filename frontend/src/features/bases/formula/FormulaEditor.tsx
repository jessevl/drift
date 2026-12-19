/**
 * @file FormulaEditor.tsx
 * @description The editor of a formula field: the expression with syntax colors (which keep going through an unclosed text), a wavy underline where it fails to parse, the matching bracket at the caret, completion that knows where the caret is (field names after `{`, functions and fields elsewhere, nothing inside a text), signature help and one line of docs for the function the caret is in (from the generated manifest), a result-type badge, inline errors (syntax, unknown field, a circle among computed fields) and a live preview on the first rows formatted as the cells will show it. The expression is shown with field names and stored with field ids (bare names too), so renaming a field never breaks a formula.
 * Used by: the field panel (FieldConfig).
 */
import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cellText } from '@/items/bases/format';
import { evalNode } from '@/items/bases/formula/evaluate';
import { envFor, expressionProblem, expressionToIds, expressionToNames } from '@/items/bases/formula/cells';
import { parse, tokenizeLoose } from '@/items/bases/formula/parse';
import { isErr, toJson, type V } from '@/items/bases/formula/value';
import { liveFields, type BaseDoc, type BaseRow, type FieldDef } from '@/items/bases/types';
import { fieldTypeLabel } from '../fieldLabels';
import { argIndex, callAt, matchingBracket, resultTypeOfText, suggestionsAt, syntaxErrorOf, type Suggestion } from './formulaAssist';

const CLASS: Record<string, string> = {
  ref: 'text-[var(--hue-blue-ink)]',
  ident: 'text-[var(--hue-teal-ink)]',
  str: 'text-[var(--hue-green-ink)]',
  num: 'text-[var(--hue-yellow-ink)]',
  op: 'text-[var(--ink-2)]',
  bad: 'text-[var(--color-danger-fg)]',
};

const TYPE_LABEL: Record<string, string> = { number: 'Number', text: 'Text', boolean: 'True or false', date: 'Date', list: 'List' };

/** The expression as colored spans, with the error span underlined and the brackets at the caret marked. */
function highlight(text: string, error: { start: number; end: number } | null, brackets: [number, number] | null): ReactNode[] {
  const chars = Array.from(text);
  const kinds: string[] = chars.map(() => '');
  for (const t of tokenizeLoose(text)) for (let i = t.start; i < t.end; i++) kinds[i] = CLASS[t.kind] ?? '';
  const out: ReactNode[] = [];
  let i = 0;
  while (i < chars.length) {
    const inError = error !== null && i >= error.start && i < error.end;
    const bracket = brackets !== null && (i === brackets[0] || i === brackets[1]);
    let j = i + 1;
    while (j < chars.length && kinds[j] === kinds[i] && (error !== null && j >= error.start && j < error.end) === inError && !(brackets !== null && (j === brackets[0] || j === brackets[1])) && !bracket) j++;
    const cls = [kinds[i], inError ? 'underline decoration-wavy decoration-[var(--color-danger-fg)]' : '', bracket ? 'rounded-sm bg-[var(--hover)] font-semibold' : ''].join(' ');
    out.push(
      <span key={i} className={cls}>
        {chars.slice(i, j).join('')}
      </span>,
    );
    i = j;
  }
  // An error at the very end (a missing bracket) gets a marked gap.
  if (error !== null && error.start >= chars.length) out.push(<span key="end" className="underline decoration-wavy decoration-[var(--color-danger-fg)]">{' '}</span>);
  return out;
}

interface Props {
  doc: BaseDoc;
  baseId: string;
  /** The field being edited (excluded from suggestions), or null for a new one. */
  field: FieldDef | null;
  /** The stored expression (field ids). */
  value: string;
  /** Called with the stored form whenever the text changes, and whether it can be saved. */
  onChange: (expression: string, valid: boolean) => void;
  /** Rows the preview evaluates on. */
  sampleRows: BaseRow[];
}

export function FormulaEditor({ doc, baseId, field, value, onChange, sampleRows }: Props) {
  const id = useId();
  const [text, setText] = useState(() => expressionToNames(doc, value));
  const [caret, setCaret] = useState(0);
  const [picked, setPicked] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);
  const fields = useMemo(() => liveFields(doc).filter((f) => f.id !== field?.id), [doc, field?.id]);

  const syntax = useMemo(() => syntaxErrorOf(text), [text]);
  const problem = useMemo(() => (text.trim() === '' ? '' : expressionProblem(doc, baseId, field, expressionToIds(doc, text))), [text, doc, baseId, field]);
  const resultType = useMemo(() => (syntax ? null : resultTypeOfText(doc, text)), [doc, text, syntax]);

  /** Sends the stored form of a text, valid only when it can be saved as it is. */
  const commit = (next: string) => {
    const stored = expressionToIds(doc, next);
    onChange(stored, next.trim() !== '' && expressionProblem(doc, baseId, field, stored) === '');
  };

  const [now] = useState(() => Date.now());
  const preview = useMemo(() => {
    if (problem || text.trim() === '') return [];
    let node;
    try {
      node = parse(text);
    } catch {
      return [];
    }
    const shown: FieldDef = { id: field?.id ?? '__preview', name: field?.name ?? 'Preview', type: 'formula', config: { ...(field?.config ?? {}), resultType: resultType ?? undefined } };
    return sampleRows.slice(0, 3).map((row) => {
      const v: V = evalNode(node, envFor(doc, row, now));
      if (isErr(v)) return { error: true, text: v.e };
      const t = cellText(shown, toJson(v));
      return { error: false, text: t === '' ? '(empty)' : t };
    });
  }, [problem, text, sampleRows, doc, now, field, resultType]);

  const suggestions = useMemo(() => suggestionsAt(text, caret, fields, fieldTypeLabel), [text, caret, fields]);
  const call = useMemo(() => callAt(text, caret), [text, caret]);
  const brackets = useMemo(() => matchingBracket(text, caret), [text, caret]);

  /** Puts the caret at a character offset of a text (the textarea counts UTF-16 units). */
  const place = (next: string, pos: number) =>
    requestAnimationFrame(() => {
      const units = Array.from(next).slice(0, pos).join('').length;
      area.current?.focus();
      area.current?.setSelectionRange(units, units);
      setCaret(pos);
    });

  const apply = (s: Suggestion) => {
    const chars = Array.from(text);
    const next = chars.slice(0, s.from).join('') + s.insert + chars.slice(caret).join('');
    setText(next);
    commit(next);
    place(next, s.from + Array.from(s.insert).length);
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggestions.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setPicked((p) => (p + (e.key === 'ArrowDown' ? 1 : suggestions.length - 1)) % suggestions.length);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const s = suggestions[picked % suggestions.length];
      if (s) apply(s);
    }
  };

  const caretOf = (el: HTMLTextAreaElement) => Array.from(el.value.slice(0, el.selectionStart)).length;
  const status = syntax ? syntax.message : problem;
  const shownArg = call ? argIndex(call.spec, call.arg) : -1;

  return (
    <div className="flex flex-col gap-1.5" data-testid="formula-editor">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="text-xs text-[var(--ink-2)]">
          Formula
        </label>
        {resultType ? (
          <span className="rounded-full bg-[var(--paper-2)] px-2 py-0.5 text-[11px] text-[var(--ink-2)]" data-testid="formula-result-type" title="What this formula returns">
            {TYPE_LABEL[resultType] ?? resultType}
          </span>
        ) : null}
      </div>
      <div className="relative rounded-md border border-[var(--line-2)] bg-[var(--paper)] focus-within:border-[var(--focus-ring)]">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words p-2 font-mono text-[13px] leading-5 text-[var(--ink)]" data-testid="formula-highlight">
          {highlight(text, syntax, brackets)}
        </div>
        <textarea
          id={id}
          ref={area}
          value={text}
          rows={3}
          spellCheck={false}
          aria-describedby={`${id}-status`}
          aria-invalid={status !== ''}
          placeholder={'{Price} * {Quantity}'}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(caretOf(e.target));
            setPicked(0);
            commit(e.target.value);
          }}
          onSelect={(e) => setCaret(caretOf(e.currentTarget))}
          onKeyDown={onKey}
          className="relative w-full resize-none bg-transparent p-2 font-mono text-[13px] leading-5 text-transparent caret-[var(--ink)] outline-none selection:bg-[var(--coral-soft)] placeholder:text-[var(--ink-3)]"
        />
      </div>
      {call ? (
        <div className="rounded-md bg-[var(--paper-2)] px-2 py-1 text-xs text-[var(--ink-2)]" data-testid="formula-signature">
          <span className="font-mono text-[var(--ink)]">
            {call.spec.name}(
            {call.spec.args.map((a, i) => (
              <span key={a.name}>
                {i > 0 ? ', ' : ''}
                <span className={i === shownArg ? 'font-semibold underline' : ''}>{a.rest ? `${a.name}...` : a.optional ? `[${a.name}]` : a.name}</span>
              </span>
            ))}
            )
          </span>
          <span className="block">{call.spec.doc}</span>
        </div>
      ) : null}
      {suggestions.length > 0 ? (
        <ul role="listbox" aria-label="Suggestions" className="max-h-44 overflow-y-auto rounded-md border border-[var(--line)] bg-[var(--paper)] p-1" data-testid="formula-suggestions">
          {suggestions.map((s, i) => (
            <li key={`${s.label}-${s.insert}`} role="presentation">
              <button type="button" role="option" aria-selected={i === picked % suggestions.length} onMouseDown={(e) => e.preventDefault()} onClick={() => apply(s)} className={`flex w-full flex-col rounded px-2 py-1 text-left text-xs text-[var(--ink)] hover:bg-[var(--hover)] ${i === picked % suggestions.length ? 'bg-[var(--hover)]' : ''}`}>
                <span className="font-mono">{s.label}</span>
                {s.detail ? <span className="truncate text-[11px] text-[var(--ink-2)]">{s.detail}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <p id={`${id}-status`} role={status ? 'alert' : 'status'} className={`text-xs ${status ? 'text-[var(--color-danger-fg)]' : 'text-[var(--ink-2)]'}`} data-testid="formula-status">
        {status || (text.trim() === '' ? 'Type a formula. Use {Field name} to read a field.' : 'The formula is valid.')}
      </p>
      {preview.length > 0 ? (
        <ul aria-label="Preview" className="flex flex-col gap-0.5 text-xs text-[var(--ink-2)]" data-testid="formula-preview">
          {preview.map((p, i) => (
            <li key={i} className={p.error ? 'text-[var(--color-danger-fg)]' : ''}>
              Row {i + 1}: <span className="font-medium text-[var(--ink)]">{p.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
