/**
 * @file InfoDescription.tsx
 * @description A folder's description in Details on a phone: tap to add or change it. It is the same text the folder's list shows under its count, kept in the folder's view settings.
 * Used by: InfoPanel.
 */
import { Description } from '@/items/children/FolderHeader';
import { useViewSettings } from '@/items/children/useViewSettings';
import type { Item } from '@/items/types';
import { PanelSection } from './infoParts';

export function InfoDescription({ item }: { item: Item }) {
  const { view, update } = useViewSettings(item.id);
  return (
    <PanelSection title="Description">
      <Description value={view.description} onSave={(description) => update({ description })} />
    </PanelSection>
  );
}
