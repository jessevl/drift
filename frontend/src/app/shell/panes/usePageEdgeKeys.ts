/**
 * @file usePageEdgeKeys.ts
 * @description Ctrl+End / Ctrl+Home (Cmd+Down / Cmd+Up) in the Pages tree while a page is open, or being opened from its row, go to the page: the caret goes to its end or start, as a writer expects right after opening a page from the tree with a click. Plain Home / End and the arrows stay the tree's own. The page may still be opening; the key waits for it, and so do the letters typed after it (editor/edgeRequest).
 * Used by: PagesPane.
 */
import { useEffect } from 'react';
import { edgeKey } from '@/editor/setup/edgeKey';
import { edgeRequestWaiting, keepTyped, requestEdge } from '@/editor/edgeRequest';
import { itemIdOfPath } from '../views';

export function usePageEdgeKeys(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      // Letters typed after the key, while the page is still opening, go to the page.
      if (target === document.body && edgeRequestWaiting() && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        keepTyped(event.key);
        return;
      }
      if (!(target instanceof HTMLElement) || target.closest('[role="tree"]') === null) return;
      const edge = edgeKey(event);
      // The page being opened: the tree shows a clicked row current at once and changes the route a frame later, so a key
      // pressed in between names the row's page; otherwise the page that is open now (the pane may not have rendered it yet).
      const opening = target.closest<HTMLElement>('[aria-current="page"][href]')?.getAttribute('href');
      const currentId = (opening ? itemIdOfPath(opening) : null) ?? itemIdOfPath(window.location.pathname);
      if (!edge || !currentId) return;
      event.preventDefault();
      event.stopPropagation();
      // The focus leaves the tree, so the letters that follow are not the tree's type-ahead.
      target.blur();
      requestEdge(currentId, edge);
    };
    // The capture phase: ahead of the tree's own Home / End.
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, []);
}
