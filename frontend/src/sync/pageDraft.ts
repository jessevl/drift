/**
 * @file pageDraft.ts
 * @description The draft of a document that was handed to the editor's save but not yet written to the device's store: a browser closed or killed within the save's delay runs no handler, so each change is also kept here, synchronously, in localStorage. The draft carries the hashes of the documents it may replace: the one last loaded or confirmed stored on this device, and the ones this device handed to its store since without the write finishing (a page left at once can leave any of them stored). On the next open it is applied only while the document still is one of those, so edits another person or device made in between are never overwritten by it.
 * Used by: sync/useItemDocument, app/shell/signOut (drafts are private data and go with the rest).
 */

const PREFIX = 'drift-draft:';
const DOC = `${PREFIX}doc:`;
const BASE = `${PREFIX}base:`;
/** A page too large for the draft keeps only the normal save. */
const MAX_DRAFT_CHARS = 1_500_000;

/** The value with its object keys in order, so two documents that differ only in key order hash alike (the engine stores keys in another order than the editor writes them). */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonical(item)]),
    );
  }
  return value;
}

/** A hash of a stored document (a JSON string, or null for a page with none yet), independent of key order. */
export function docHash(doc: string | null): string {
  let text = 'null';
  if (doc !== null) {
    try {
      text = JSON.stringify(canonical(JSON.parse(doc)));
    } catch {
      text = doc;
    }
  }
  // FNV-1a, twice over different seeds: short, and a collision needs two different documents to agree in 64 bits.
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ code, 0x85ebca6b) >>> 0;
  }
  return `${a.toString(16)}${b.toString(16)}`;
}

/** Keeps `text` (the editor's document as JSON) as the draft of the item, to replace a document whose hash is one of `bases`. */
export function writeDraft(itemId: string, bases: string | readonly string[], text: string): void {
  try {
    if (text.length > MAX_DRAFT_CHARS) return;
    localStorage.setItem(DOC + itemId, text);
    localStorage.setItem(BASE + itemId, typeof bases === 'string' ? bases : bases.join(','));
  } catch {
    // Storage full or blocked: the normal save still runs.
  }
}

/** The draft left for the item and the hashes of the documents it may replace, or null. */
export function readDraft(itemId: string): { doc: Record<string, unknown>; bases: string[] } | null {
  try {
    const text = localStorage.getItem(DOC + itemId);
    const base = localStorage.getItem(BASE + itemId);
    const parsed: unknown = text === null ? null : JSON.parse(text);
    if (base === null || parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return { doc: parsed as Record<string, unknown>, bases: base.split(',') };
  } catch {
    return null;
  }
}

/** Removes the item's draft; with `onlyIf` only when the draft is that text (a later change keeps its own). */
export function dropDraft(itemId: string, onlyIf?: string): void {
  try {
    if (onlyIf !== undefined && localStorage.getItem(DOC + itemId) !== onlyIf) return;
    localStorage.removeItem(DOC + itemId);
    localStorage.removeItem(BASE + itemId);
  } catch {
    // Nothing to remove.
  }
}

/** Removes every draft on the device (sign-out). */
export function clearAllDrafts(): void {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key);
  } catch {
    // Storage blocked: nothing was kept.
  }
}
