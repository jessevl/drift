/**
 * @file wordDiff.ts
 * @description The difference between a text and its rewritten version, word by word: the words kept, the words taken out and the words put in, in reading order, for "Rewritten by AI" to show; and the same difference as edits at offsets of the original, so a rewrite goes into a block as small changes that keep the marks and links of the words it does not touch. A longest common subsequence over words (with the spaces after them), which is plenty for a page's selection; past a few thousand words it gives up: all out, all in.
 * Used by: RewriteReview, editor/ai/rewriteTarget.
 */

export interface DiffPart {
  kind: 'same' | 'out' | 'in';
  text: string;
}

/** Splits into words, each keeping the space after it, so the parts join back to the text. */
function words(text: string): string[] {
  return text.match(/\S+\s*|\s+/g) ?? [];
}

const LIMIT = 4000;

/** One step of the alignment: a word in both (`a` the original's spelling, `b` the new one's), only in the original, or only in the new text. */
type Step = { kind: 'same'; a: string; b: string } | { kind: 'out'; a: string } | { kind: 'in'; b: string };

function align(before: string, after: string): Step[] {
  const a = words(before);
  const b = words(after);
  if (a.length * b.length > LIMIT * LIMIT / 4) return [{ kind: 'out', a: before }, { kind: 'in', b: after }];
  const key = (w: string) => w.trimEnd();
  // lcs[i][j]: the longest common run of a[i..] and b[j..].
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    const row = lcs[i] ?? [];
    const next = lcs[i + 1] ?? [];
    for (let j = b.length - 1; j >= 0; j--) row[j] = key(a[i] ?? '') === key(b[j] ?? '') ? (next[j + 1] ?? 0) + 1 : Math.max(next[j] ?? 0, row[j + 1] ?? 0);
  }
  const steps: Step[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const wa = a[i];
    const wb = b[j];
    if (wa !== undefined && wb !== undefined && key(wa) === key(wb)) {
      steps.push({ kind: 'same', a: wa, b: wb });
      i++;
      j++;
    } else if (wb !== undefined && (wa === undefined || (lcs[i]?.[j + 1] ?? 0) >= (lcs[i + 1]?.[j] ?? 0))) {
      steps.push({ kind: 'in', b: wb });
      j++;
    } else {
      steps.push({ kind: 'out', a: wa ?? '' });
      i++;
    }
  }
  return steps;
}

export function wordDiff(before: string, after: string): DiffPart[] {
  return merge(align(before, after).map((step) => (step.kind === 'in' ? { kind: 'in', text: step.b } : step.kind === 'out' ? { kind: 'out', text: step.a } : { kind: 'same', text: step.b })));
}

/** A change at an offset of the original: `remove` characters go, `insert` comes in their place. */
export interface TextEdit {
  at: number;
  remove: number;
  insert: string;
}

/** The changes that turn `before` into `after`, in reading order and never overlapping; a word kept with other spacing after it is a change of that word. */
export function wordEdits(before: string, after: string): TextEdit[] {
  const edits: TextEdit[] = [];
  let at = 0;
  let open: TextEdit | null = null;
  const change = (remove: string, insert: string) => {
    if (!open) {
      open = { at, remove: 0, insert: '' };
      edits.push(open);
    }
    open.remove += remove.length;
    open.insert += insert;
  };
  for (const step of align(before, after)) {
    if (step.kind === 'same' && step.a === step.b) open = null;
    else if (step.kind === 'same') change(step.a, step.b);
    else if (step.kind === 'out') change(step.a, '');
    else change('', step.b);
    at += step.kind === 'in' ? 0 : step.a.length;
  }
  return edits;
}

/** Joins neighbours of the same kind, and puts each run taken out before the run put in its place. */
function merge(parts: DiffPart[]): DiffPart[] {
  const out: DiffPart[] = [];
  for (const part of parts) {
    if (!part.text) continue;
    const last = out[out.length - 1];
    if (last && last.kind === part.kind) last.text += part.text;
    else out.push({ ...part });
  }
  for (let k = 1; k < out.length; k++) {
    const prev = out[k - 1];
    const cur = out[k];
    if (prev && cur && prev.kind === 'in' && cur.kind === 'out') {
      out[k - 1] = cur;
      out[k] = prev;
    }
  }
  return out;
}

/** Whether the rewritten text changes anything but spacing. */
export function changesAnything(before: string, after: string): boolean {
  return before.replace(/\s+/g, ' ').trim() !== after.replace(/\s+/g, ' ').trim();
}
