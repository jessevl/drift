/**
 * @file useHistoryCaption.ts
 * @description The quiet "Saved to history 14:02" caption of a page's header: while the person edits the page, the newest snapshot is looked up now and then, and the caption appears once the server has taken one after the page was opened. No spinner, no toast for automatic snapshots.
 *
 * Used by: PageBody.
 */
import { useEffect, useState } from 'react';
import { listPageVersions } from '@/api/pageVersionsApi';
import { parseTime } from '@/lib/format';
import { usePageVersionStore } from '@/stores/pageVersionStore';

/** How often the newest snapshot is looked up while the page is being edited. */
const POLL_MS = 30_000;

/** The time of the newest snapshot taken since the page was opened, or ''. */
export function useHistoryCaption(itemId: string): string {
  const [openedAt] = useState(() => Date.now());
  const edited = usePageVersionStore((s) => s.edited[itemId] === true);
  const savedAt = usePageVersionStore((s) => s.savedAt[itemId] ?? '');

  useEffect(() => {
    if (!edited) return;
    let live = true;
    const look = () => {
      if (document.visibilityState === 'hidden') return;
      listPageVersions(itemId, '', 2)
        .then((page) => {
          const newest = page.versions.find((v) => !v.current);
          if (live && newest && parseTime(newest.created) >= openedAt) usePageVersionStore.getState().noteSaved(itemId, newest.created);
        })
        .catch(() => undefined);
    };
    const timer = window.setInterval(look, POLL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [itemId, edited, openedAt]);

  return savedAt;
}
