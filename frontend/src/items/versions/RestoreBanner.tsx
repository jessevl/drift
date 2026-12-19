/**
 * @file RestoreBanner.tsx
 * @description The banner other people see while the item is open and someone restores a version: "Restored to the version from 12 Oct, 14:02 by Mila." The editor already shows the restored content (the sync engine hands the replaced document to it). Offline edits merge on top by block, which the banner says.
 *
 * Used by: PageBody.
 */
import { useState } from 'react';
import { StatusBanner } from '@frameer/components';
import { docMergeOf } from '@/items/registry';
import type { Item } from '@/items/types';
import { parseTime } from '@/lib/format';
import { useAuthStore } from '@/stores/authStore';
import { restoreBannerText, restoreNoticeOf } from './restoreNotice';

/** The unit the type's documents merge by, for the banner's sentence. */
function mergeUnit(type: Item['type']): string {
  const kind = docMergeOf(type);
  if (kind === 'elements') return 'element by element';
  return kind === 'keyed' ? 'field by field and view by view' : 'block by block';
}

export function RestoreBanner({ item }: { item: Item }) {
  const me = useAuthStore((s) => s.user?.id);
  // Only restores that happen while the page is open count; the marker of an earlier one stays in `meta`.
  const [openedAt] = useState(() => Date.now());
  const [dismissed, setDismissed] = useState('');
  const notice = restoreNoticeOf(item.meta);
  if (!notice || notice.by === me || notice.at === dismissed || parseTime(notice.at) < openedAt - 2000) return null;
  return (
    <StatusBanner
      variant="info"
      title={restoreBannerText(notice)}
      description={`Changes you made that have not synced yet are merged on top, ${mergeUnit(item.type)}.`}
      className="mb-3"
      action={{ label: 'Dismiss', onClick: () => setDismissed(notice.at) }}
    />
  );
}
