/**
 * @file parseSmartSentence.ts
 * @description Turns a plain sentence ("pdf files #tax bigger than 100 MB not opened in 6 months") into smart folder rules with a small deterministic grammar: no network and no model. Words it understands become rules; every other word becomes one `text contains` rule, shown as such; the few filler words it skips are reported, so nothing is dropped silently.
 * Used by: the editor's natural-language field and the palette.
 */
import type { SmartDurationUnit } from '@/generated/smartFields';
import type { SmartRule, SmartScope, SmartShowKind } from '@/items/smartDoc';

export interface ParseContext {
  /** Folders a sentence can name with "in <folder>". */
  folders: ReadonlyArray<{ id: string; name: string }>;
}

export interface ParsedSentence {
  show: SmartShowKind[];
  rules: SmartRule[];
  scope: SmartScope | null;
  /** Filler words that were skipped (the, of, ...). */
  ignored: string[];
}

const FILLER = new Set(['a', 'an', 'the', 'and', 'of', 'that', 'which', 'are', 'is', 'show', 'me', 'my', 'all', 'anything', 'everything', 'with', 'whose', 'to', 'for', 'only', 'items', 'item', 'stuff']);

const KINDS: Array<{ pattern: RegExp; kind: SmartShowKind }> = [
  { pattern: /\bpages?\b|\bnotes?\b/, kind: 'page' },
  { pattern: /\bphotos?\b|\bpictures?\b/, kind: 'photo' },
  { pattern: /\b(?:white)?boards?\b/, kind: 'board' },
  { pattern: /\bfolders?\b/, kind: 'folder' },
  { pattern: /\bfiles?\b/, kind: 'file' },
];

const FILE_KINDS: Array<{ pattern: RegExp; kind: string }> = [
  { pattern: /\bpdfs?\b/, kind: 'pdf' },
  { pattern: /\b(?:documents?|docs?)\b/, kind: 'document' },
  { pattern: /\b(?:spreadsheets?|sheets?)\b/, kind: 'sheet' },
  { pattern: /\b(?:images?)\b/, kind: 'image' },
  { pattern: /\bvideos?\b/, kind: 'video' },
  { pattern: /\barchives?\b|\bzips?\b/, kind: 'archive' },
];

const UNIT = '(day|days|week|weeks|month|months)';
const NUM = '(\\d+)';

function unitOf(word: string): SmartDurationUnit {
  return word.startsWith('week') ? 'weeks' : word.startsWith('month') ? 'months' : 'days';
}

const BYTES: Record<string, number> = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 };

const DATE_FIELDS = '(modified|created|taken)';

/** Parses a sentence. `context` names the folders "in <folder>" can mean. */
export function parseSmartSentence(text: string, context: ParseContext): ParsedSentence {
  let rest = ` ${text.toLowerCase().replace(/\s+/g, ' ').trim()} `;
  const show: SmartShowKind[] = [];
  const rules: SmartRule[] = [];
  const found: { scope: SmartScope | null } = { scope: null };

  /** Applies a pattern once per match, removing what it matched. */
  const take = (pattern: RegExp, handle: (match: string[]) => void) => {
    const global = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
    rest = rest.replace(global, (...args: unknown[]) => {
      handle(args.slice(0, -2) as string[]);
      return ' ';
    });
  };

  // Quoted text is searched as written.
  take(/"([^"]+)"/, (m) => {
    rules.push({ field: 'text', op: 'contains', value: m[1] ?? '' });
  });

  // Folders: "in House", longest names first.
  for (const folder of [...context.folders].sort((a, b) => b.name.length - a.name.length)) {
    const name = folder.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`\\b(?:in|inside|within) (?:the )?${name}\\b`);
    if (!found.scope && pattern.test(rest)) {
      take(pattern, () => {
        found.scope = { kind: 'folder', folder: folder.id, subtree: true };
      });
    }
  }

  take(/#([\p{L}\p{N}_-]+)/u, (m) => {
    rules.push({ field: 'tag', op: 'has_any', value: [m[1] ?? ''] });
  });

  take(/\bnever opened\b/, () => rules.push({ field: 'opened', op: 'never' }));
  take(new RegExp(`\\b(?:not|haven'?t been|hasn'?t been) opened (?:in|for|since)(?: the last)? ${NUM} ${UNIT}\\b`), (m) =>
    rules.push({ field: 'opened', op: 'older_than', value: { n: Number(m[1]), unit: unitOf(m[2] ?? '') } }),
  );
  take(new RegExp(`\\bopened (?:in )?the last ${NUM} ${UNIT}\\b`), (m) => rules.push({ field: 'opened', op: 'within', value: { n: Number(m[1]), unit: unitOf(m[2] ?? '') } }));

  // Dates: "modified in the next 14 days", "modified last 30 days", "created this week", "modified today".
  take(new RegExp(`\\b${DATE_FIELDS} (?:in )?(?:the )?next ${NUM} ${UNIT}\\b`), (m) =>
    rules.push({ field: m[1] ?? '', op: 'in_next', value: { n: Number(m[2]), unit: unitOf(m[3] ?? '') } }),
  );
  take(new RegExp(`\\b${DATE_FIELDS} (?:in )?(?:the )?(?:last|past) ${NUM} ${UNIT}\\b`), (m) =>
    rules.push({ field: m[1] ?? '', op: 'in_last', value: { n: Number(m[2]), unit: unitOf(m[3] ?? '') } }),
  );
  take(new RegExp(`\\b(?:older|more) than ${NUM} ${UNIT}(?: ago| old)?\\b`), (m) => rules.push({ field: 'modified', op: 'older_than', value: { n: Number(m[1]), unit: unitOf(m[2] ?? '') } }));
  take(new RegExp(`\\b${DATE_FIELDS} (today|this week|this month)\\b`), (m) =>
    rules.push({ field: m[1] ?? '', op: m[2] === 'today' ? 'is_today' : m[2] === 'this week' ? 'is_this_week' : 'is_this_month' }),
  );

  // Sizes.
  take(/\b(?:bigger|larger|greater|over|more) than (\d+(?:\.\d+)?) ?(b|kb|mb|gb|tb)\b/, (m) =>
    rules.push({ field: 'size', op: 'greater_than', value: Math.round(Number(m[1]) * (BYTES[m[2] ?? 'b'] ?? 1)) }),
  );
  take(/\b(?:smaller|less|under) than (\d+(?:\.\d+)?) ?(b|kb|mb|gb|tb)\b/, (m) =>
    rules.push({ field: 'size', op: 'less_than', value: Math.round(Number(m[1]) * (BYTES[m[2] ?? 'b'] ?? 1)) }),
  );

  // Marks.
  take(/\bstarred\b/, () => rules.push({ field: 'starred', op: 'is', value: true }));
  take(/\buntagged\b/, () => rules.push({ field: 'tag', op: 'has_no_tags' }));

  // File families first (they imply files), then the kinds.
  const families: string[] = [];
  for (const family of FILE_KINDS) {
    take(family.pattern, () => {
      families.push(family.kind);
    });
  }
  for (const entry of KINDS) {
    take(entry.pattern, () => {
      if (!show.includes(entry.kind)) show.push(entry.kind);
    });
  }
  if (families.length > 0) {
    rules.unshift({ field: 'kind', op: 'is', value: families });
    if (!show.includes('file')) show.push('file');
  }

  const words = rest.split(' ').filter(Boolean);
  const ignored = words.filter((word) => FILLER.has(word));
  const left = words.filter((word) => !FILLER.has(word));
  if (left.length > 0) rules.push({ field: 'text', op: 'contains', value: left.join(' ') });

  return { show: sortKinds(show), rules, scope: found.scope, ignored };
}

const ORDER: SmartShowKind[] = ['file', 'page', 'board', 'photo', 'folder'];

function sortKinds(kinds: SmartShowKind[]): SmartShowKind[] {
  return ORDER.filter((kind) => kinds.includes(kind));
}
