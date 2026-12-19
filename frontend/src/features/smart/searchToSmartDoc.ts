/**
 * @file searchToSmartDoc.ts
 * @description Turns a search (the typed text, its chips and the folder it was scoped to) into a smart folder's rules: free text becomes `text contains`, `#tag` tokens become `tag has any of`, kinds become what to show and a `kind` rule, people become `last changed by`, the modified range becomes a `modified` rule and the scope becomes a `location` rule. Also names the new folder from the chips ("Everything tax").
 * Used by: the command palette's "Save this search as a smart folder" (⌘S) and the search results page.
 */
import type { ItemFilters } from '@/items/viewSettings';
import type { SmartRule, SmartShowKind } from '@/items/smartDoc';
import { emptySmartDoc, type SmartDoc } from '@/items/smartDoc';

export interface SearchToSmartInput {
  query: string;
  filters: ItemFilters;
  /** A folder id the search was limited to. */
  scope?: string | undefined;
}

const FILE_FAMILIES = new Set(['pdf', 'image', 'video', 'audio', 'document', 'slides', 'text', 'sheet', 'archive', 'code', 'shortcut', 'other']);
const SHOW_OF_KIND: Record<string, SmartShowKind> = { page: 'page', tasks: 'file', whiteboard: 'board', folder: 'folder' };
const MODIFIED: Record<string, SmartRule> = {
  today: { field: 'modified', op: 'is_today' },
  week: { field: 'modified', op: 'in_last', value: { n: 7, unit: 'days' } },
  month: { field: 'modified', op: 'in_last', value: { n: 30, unit: 'days' } },
  year: { field: 'modified', op: 'in_last', value: { n: 365, unit: 'days' } },
};

/** The rules of a search, as a document. */
export function searchToSmartDoc({ query, filters, scope }: SearchToSmartInput): SmartDoc {
  const doc = emptySmartDoc();
  const rules: SmartRule[] = [];

  const tags: string[] = [...(filters.tags ?? [])];
  const words: string[] = [];
  for (const token of query.trim().split(/\s+/).filter(Boolean)) {
    if (token.startsWith('#') && token.length > 1) tags.push(token.slice(1));
    else words.push(token);
  }
  if (words.length > 0) rules.push({ field: 'text', op: 'contains', value: words.join(' ') });
  if (tags.length > 0) rules.push({ field: 'tag', op: 'has_any', value: [...new Set(tags)] });

  const show: SmartShowKind[] = [];
  const families: string[] = [];
  for (const kind of filters.kinds ?? []) {
    if (FILE_FAMILIES.has(kind)) {
      families.push(kind);
      if (!show.includes('file')) show.push('file');
    } else {
      const shown = SHOW_OF_KIND[kind];
      if (shown && kind !== 'tasks' && !show.includes(shown)) show.push(shown);
    }
  }
  if (families.length > 0) rules.push({ field: 'kind', op: 'is', value: families });
  if (filters.people?.length) rules.push({ field: 'person', op: 'modified_by', value: filters.people });
  const modified = filters.modified ? MODIFIED[filters.modified] : undefined;
  if (modified) rules.push(modified);
  if (scope) rules.push({ field: 'location', op: 'in', value: { folder: scope, subtree: true } });

  return { ...doc, show, root: { op: 'all', rules } };
}

/** "Everything tax": the default name from the chips of a search. */
export function smartNameOf({ query, filters }: SearchToSmartInput): string {
  const words = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.replace(/^#/, ''));
  const tags = (filters.tags ?? []).filter((t) => !words.includes(t));
  const kinds = filters.kinds ?? [];
  const lead = kinds.length > 0 ? `${kinds.map((k) => k.charAt(0).toUpperCase() + k.slice(1)).join(' and ')} files`.replace('Page files', 'Pages').replace('Folder files', 'Folders') : 'Everything';
  const rest = [...words, ...tags].join(' ');
  return rest ? `${lead} ${rest}` : lead === 'Everything' ? 'Saved search' : lead;
}
