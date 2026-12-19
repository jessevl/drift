/**
 * @file findInPage.ts
 * @description The text search behind the page's find bar: the ranges of every case-insensitive match in the editor's text, found with a tree walk over the text nodes (no DOM changes, so typing in the page is never disturbed), and the CSS highlights that mark them. A match lies inside one text run; a phrase split by a bold or link boundary is found per run.
 * Used by: PageFind.
 */

/** The most matches kept: a one-letter query on a long page stays cheap. */
export const MAX_MATCHES = 2000;

/** The ranges of `query` in the text under `root`, in document order. */
export function findRanges(root: HTMLElement, query: string, limit = MAX_MATCHES): Range[] {
  const needle = query.toLocaleLowerCase();
  if (needle.trim() === '') return [];
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node && ranges.length < limit; node = walker.nextNode()) {
    const haystack = (node.nodeValue ?? '').toLocaleLowerCase();
    for (let from = haystack.indexOf(needle); from !== -1 && ranges.length < limit; from = haystack.indexOf(needle, from + needle.length)) {
      const range = document.createRange();
      range.setStart(node, from);
      range.setEnd(node, from + needle.length);
      ranges.push(range);
    }
  }
  return ranges;
}

/** Whether the browser can paint highlights without touching the DOM (the CSS Custom Highlight API). */
const supportsHighlights = (): boolean => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';

/** Marks the matches, the current one stronger; with no support the current match is selected instead. */
export function paintMatches(ranges: readonly Range[], current: number): void {
  if (!supportsHighlights()) {
    const range = ranges[current];
    const selection = window.getSelection();
    if (range && selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
    return;
  }
  CSS.highlights.set('page-find', new Highlight(...ranges));
  const range = ranges[current];
  if (range) CSS.highlights.set('page-find-current', new Highlight(range));
  else CSS.highlights.delete('page-find-current');
}

export function clearMatches(): void {
  if (!supportsHighlights()) return;
  CSS.highlights.delete('page-find');
  CSS.highlights.delete('page-find-current');
}

/** Scrolls the match to the middle of the view when it is not in view already. */
export function revealMatch(range: Range | undefined): void {
  const element = range?.startContainer.parentElement;
  if (!element) return;
  const box = element.getBoundingClientRect();
  if (box.top < 120 || box.bottom > window.innerHeight - 80) element.scrollIntoView({ block: 'center', behavior: 'auto' });
}
