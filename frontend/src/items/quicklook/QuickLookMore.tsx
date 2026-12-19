/**
 * @file QuickLookMore.tsx
 * @description The "More" button of Quick Look's header and its menu: what the bar has no room for (Add to album, Version history, Open in a new tab, Download, and on a phone Edit, Share and Delete). A menu under the button on a desktop, a bottom sheet on a phone.
 * Used by: QuickLookHeader.
 */
import { useState } from 'react';
import { usePhoneWidth } from '@frameer/components/ui/FloatingSurface';
import { Download, ExternalLink, History, Images, MoreHorizontal, Pencil, Share2, Trash2 } from '@/items/icons/lucide';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';

const ICON = 'h-4 w-4';

export interface MoreActions {
  /** Phones only: the bar has no room for Edit and Share, which wait here. */
  edit?: (() => void) | undefined;
  share?: (() => void) | undefined;
  /** Phones only: the bar has no room for Delete. */
  remove?: (() => void) | undefined;
  addToAlbum?: (() => void) | undefined;
  history?: { on: boolean; toggle: () => void } | undefined;
  /** A file's link (a new tab); absent for native items. */
  newTabHref?: string | undefined;
  download: () => void;
}

export function QuickLookMore({ actions, className }: { actions: MoreActions; className: string }) {
  const phone = usePhoneWidth();
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const entries: MenuEntry[] = [];
  if (actions.edit) entries.push({ id: 'edit', label: 'Edit', icon: <Pencil className={ICON} strokeWidth={1.7} aria-hidden="true" />, onSelect: actions.edit });
  if (actions.share) entries.push({ id: 'share', label: 'Share', icon: <Share2 className={ICON} strokeWidth={1.7} aria-hidden="true" />, onSelect: actions.share });
  if (actions.addToAlbum) entries.push({ id: 'album', label: 'Add to album', icon: <Images className={ICON} strokeWidth={1.7} aria-hidden="true" />, onSelect: actions.addToAlbum });
  if (actions.history) entries.push({ id: 'history', label: 'Version history', icon: <History className={ICON} strokeWidth={1.7} aria-hidden="true" />, checked: actions.history.on, onSelect: actions.history.toggle });
  if (actions.newTabHref) entries.push({ id: 'new-tab', label: 'Open in new tab', icon: <ExternalLink className={ICON} strokeWidth={1.7} aria-hidden="true" />, onSelect: () => window.open(actions.newTabHref, '_blank', 'noopener,noreferrer') });
  entries.push({ id: 'download', label: 'Download', icon: <Download className={ICON} strokeWidth={1.7} aria-hidden="true" />, onSelect: actions.download });
  if (actions.remove) entries.push({ id: 'delete', label: 'Move to trash', icon: <Trash2 className={ICON} strokeWidth={1.7} aria-hidden="true" />, danger: true, divider: true, onSelect: actions.remove });
  return (
    <>
      <button type="button" aria-label="More" title="More" aria-haspopup="menu" aria-expanded={anchor !== null} onClick={(event) => setAnchor(anchorOf(event.currentTarget))} className={className}>
        <MoreHorizontal className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
      </button>
      {anchor ? (
        <FloatingPanel anchor={anchor} onClose={() => setAnchor(null)} label="More" role="menu" sheet={phone} className="w-[230px]">
          <MenuList entries={entries} onDone={() => setAnchor(null)} />
        </FloatingPanel>
      ) : null}
    </>
  );
}
