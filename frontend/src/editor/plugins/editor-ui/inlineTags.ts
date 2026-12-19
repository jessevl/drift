/**
 * @file inlineTags.ts
 * @description The pure rules of the inline `#tag` picker: where a tag is being typed (a `#` at the start of a word, with no space after it), which of the workspace's tags it offers (not already on the page, matching what is typed), and whether the typed text can be made into a new tag.
 * Ported from planneer@a73f6b2:frontend/src/components/pages/PageEditor.tsx (normalizeTagValue, refreshInlineTagPicker, inlineTagOptions)
 *
 * Used by: useInlineTagPicker.
 */

/** A tag without its leading hashes and with single spaces. */
export function normalizeTag(tag: string): string {
  return tag.trim().replace(/^#+/, '').replace(/\s+/g, ' ');
}

/** The key tags are compared by: case does not matter. */
export function tagKey(tag: string): string {
  return normalizeTag(tag).toLowerCase();
}

/** A tag being typed: where its `#` is in the text before the caret, and what follows it. */
export interface TagTrigger {
  start: number;
  query: string;
}

/**
 * The tag being typed at the end of `textBeforeCaret`, or null. The `#` must start the text or follow a space (so `a#b`, a `##` heading
 * shortcut and a URL fragment do not open it), and nothing after it may be a space.
 */
export function findTagTrigger(textBeforeCaret: string): TagTrigger | null {
  const start = textBeforeCaret.lastIndexOf('#');
  if (start < 0) return null;
  const before = start > 0 ? textBeforeCaret.charAt(start - 1) : '';
  if (before !== '' && !/\s/.test(before)) return null;
  const query = textBeforeCaret.slice(start + 1);
  if (/\s/.test(query)) return null;
  return { start, query };
}

/** The workspace's tags the picker lists: not on the page yet, containing what is typed, once each (case ignored). */
export function tagOptions(known: readonly string[], onPage: readonly string[], query: string): string[] {
  const taken = new Set(onPage.map(tagKey));
  const needle = query.trim().toLowerCase();
  const seen = new Set<string>();
  const options: string[] = [];
  for (const tag of known) {
    const normalized = normalizeTag(tag);
    const key = tagKey(normalized);
    if (!normalized || seen.has(key) || taken.has(key)) continue;
    if (needle && !key.includes(needle)) continue;
    seen.add(key);
    options.push(normalized);
  }
  return options;
}

/** Whether the typed text is a tag that neither the page nor the workspace has. */
export function canCreateTag(known: readonly string[], onPage: readonly string[], query: string): boolean {
  const key = tagKey(query);
  if (!key) return false;
  return ![...known, ...onPage].some((tag) => tagKey(tag) === key);
}
