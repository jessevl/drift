/**
 * @file VersionsPage.tsx
 * @description The full version list as a page of the Info panel: a back chevron, "Versions" and the item's name over the list (preview, download, label, restore, compare; the page history's own rows for pages and whiteboards). It replaces the panel's content, so the panel never grows longer than the screen; the list scrolls inside the panel's own scroll.
 * Used by: InfoPanel (lazy, opened by the Versions card's "All versions" button and the activity timeline's version links).
 */
import type { Item } from '@/items/types';
import { VersionsPanel } from './VersionsPanel';
import { VersionsShell } from './VersionsShell';

export function VersionsPage({ item, onBack }: { item: Item; onBack: () => void }) {
  return (
    <VersionsShell item={item} onBack={onBack}>
      <VersionsPanel embedded />
    </VersionsShell>
  );
}
