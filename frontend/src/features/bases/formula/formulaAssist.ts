/**
 * @file formulaAssist.ts
 * @description The pure parts of the formula editor: what to suggest at the caret (field names after `{`, functions elsewhere, nothing inside a text), the function whose arguments the caret is in (for signature help and docs from the generated manifest), the bracket that matches the one at the caret, the error span of a formula that does not parse, and the expression's result type.
 * Used by: FormulaEditor.
 */
import { FORMULA_FUNCTIONS, FUNCTION_NAMES, type FormulaFunctionSpec } from '@/generated/formulaFunctions';
import { FormulaSyntaxError, parse, tokenizeLoose, type Token } from '@/items/bases/formula/parse';
import { infer, stored, type ResultType } from '@/items/bases/formula/types';
import { refTarget } from '@/items/bases/formula/cells';
import { valueType } from '@/items/bases/resultTypes';
import type { BaseDoc, FieldDef } from '@/items/bases/types';

export interface Suggestion {
  label: string;
  /** A line under the label: the field type or the function's docs. */
  detail: string;
  /** What replaces the text from `from` to the caret (character offsets). */
  insert: string;
  from: number;
}

const SPECS = new Map<string, FormulaFunctionSpec>();
for (const s of FORMULA_FUNCTIONS) for (const name of [s.name, ...s.aliases]) SPECS.set(name.toLowerCase(), s);

/** The spec of a function by any of its names. */
export const specOf = (name: string): FormulaFunctionSpec | undefined => SPECS.get(name.toLowerCase());

/** The token the caret is inside or right after (offsets in characters). */
function tokenAt(toks: Token[], caret: number): Token | undefined {
  return toks.find((t) => t.kind !== 'eof' && t.start < caret && caret <= t.end);
}

/** What to suggest at the caret: field names inside an open `{`, functions for a word being typed, nothing inside a text. */
export function suggestionsAt(text: string, caret: number, fields: FieldDef[], fieldDetail: (f: FieldDef) => string): Suggestion[] {
  const chars = Array.from(text);
  const toks = tokenizeLoose(text);
  const at = tokenAt(toks, caret);
  if (at?.kind === 'str') return [];
  if (at?.kind === 'ref' && (caret < at.end || chars[at.end - 1] !== '}')) {
    const prefix = chars.slice(at.start + 1, caret).join('').trim().toLowerCase();
    return fields
      .filter((f) => f.name.toLowerCase().includes(prefix))
      .slice(0, 8)
      .map((f) => ({ label: f.name, detail: fieldDetail(f), insert: `{${f.name}}`, from: at.start }));
  }
  if (at?.kind !== 'ident' || caret !== at.end) return [];
  const prev = toks[toks.indexOf(at) - 1];
  const afterDot = prev?.kind === 'op' && prev.text === '.';
  const word = at.text.toLowerCase();
  const out: Suggestion[] = FUNCTION_NAMES.filter((name) => name.toLowerCase().startsWith(word) && name.toLowerCase() !== word)
    .slice(0, 8)
    .map((name) => ({ label: `${name}()`, detail: specOf(name)?.doc ?? '', insert: `${name}(`, from: at.start }));
  if (!afterDot) {
    for (const f of fields) {
      if (out.length >= 8) break;
      if (f.name.toLowerCase().startsWith(word) && f.name.toLowerCase() !== word) out.push({ label: f.name, detail: fieldDetail(f), insert: `{${f.name}}`, from: at.start });
    }
  }
  return out;
}

/** The function call the caret is in and which argument, for signature help. */
export function callAt(text: string, caret: number): { spec: FormulaFunctionSpec; arg: number } | null {
  const toks = tokenizeLoose(text).filter((t) => t.kind !== 'eof' && t.end <= caret);
  const stack: { name: string; arg: number }[] = [];
  toks.forEach((t, i) => {
    if (t.kind !== 'op') return;
    if (t.text === '(') {
      const prev = toks[i - 1];
      stack.push({ name: prev?.kind === 'ident' ? prev.text : '', arg: 0 });
      // A method call (`x.sum(`) passes x as the first argument.
      if (prev?.kind === 'ident' && toks[i - 2]?.kind === 'op' && toks[i - 2]?.text === '.') (stack[stack.length - 1] as { arg: number }).arg = 1;
    } else if (t.text === ')') stack.pop();
    else if (t.text === ',' && stack.length > 0) (stack[stack.length - 1] as { arg: number }).arg++;
  });
  for (let i = stack.length - 1; i >= 0; i--) {
    const frame = stack[i] as { name: string; arg: number };
    const spec = frame.name ? specOf(frame.name) : undefined;
    if (spec) return { spec, arg: frame.arg };
    if (frame.name) return null;
  }
  return null;
}

/** The index of the argument a spec shows for a position (a repeated last argument covers the rest). */
export function argIndex(spec: FormulaFunctionSpec, arg: number): number {
  const last = spec.args.length - 1;
  return arg > last && spec.args[last]?.rest ? last : arg;
}

/** The offsets of the bracket at or before the caret and its partner, or null. */
export function matchingBracket(text: string, caret: number): [number, number] | null {
  const toks = tokenizeLoose(text).filter((t) => t.kind === 'op' && (t.text === '(' || t.text === ')'));
  const here = toks.find((t) => t.start === caret) ?? toks.find((t) => t.end === caret);
  if (!here) return null;
  const i = toks.indexOf(here);
  let depth = 0;
  const step = here.text === '(' ? 1 : -1;
  for (let j = i; j >= 0 && j < toks.length; j += step) {
    const t = toks[j] as Token;
    depth += t.text === '(' ? 1 : -1;
    if (depth === 0) return [here.start, t.start];
  }
  return null;
}

/** Where a formula fails to parse (character offsets) and why, or null when it parses. */
export function syntaxErrorOf(text: string): { message: string; start: number; end: number } | null {
  if (text.trim() === '') return null;
  try {
    parse(text);
    return null;
  } catch (e) {
    if (e instanceof FormulaSyntaxError) return { message: e.message, start: e.start, end: Math.max(e.end, e.start + 1) };
    return { message: e instanceof Error ? e.message : 'Not a valid formula', start: 0, end: Array.from(text).length };
  }
}

/** The result type of an expression typed with field names. */
export function resultTypeOfText(doc: BaseDoc, text: string): ResultType | null {
  try {
    const node = parse(text);
    return stored(
      infer(node, (ref) => {
        const f = refTarget(doc, ref);
        return f ? valueType(doc, f) : undefined;
      }),
    );
  } catch {
    return null;
  }
}
