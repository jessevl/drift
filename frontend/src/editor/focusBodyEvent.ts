/**
 * @file focusBodyEvent.ts
 * @description The event the page title sends when Enter moves on into the body: the editor makes its first block the current one (the browser's focus alone leaves Yoopta without a current block, and Enter did nothing until the first click).
 *
 * `requestBodyFocus` is the same for a page opened to be written in: the caret goes to the end of its text, or the first empty line.
 * Used by: PageTitle, page-editor/usePageFocus, TodaysJournal, JournalNav.
 */
export const FOCUS_BODY_EVENT = 'drift:focus-page-body';

/** How long a request to put the caret in a page stays good: the page has to load and mount first. */
const REQUEST_MS = 8000;
const requests = new Map<string, number>();

/** Asks the editor of this item to put the caret in its text once it opens ("Open today", the journal's arrows). */
export function requestBodyFocus(itemId: string): void {
  requests.set(itemId, Date.now());
}

/** Whether the item's page was asked to take the caret on open (still pending, not expired). */
export function hasBodyFocusRequest(itemId: string): boolean {
  const at = requests.get(itemId);
  return at !== undefined && Date.now() - at < REQUEST_MS;
}

/** Marks the request as served. */
export function clearBodyFocusRequest(itemId: string): void {
  requests.delete(itemId);
}
