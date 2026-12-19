/**
 * @file useViewSettings.ts
 * @description The presentation of a folder (mode, sort, columns, filters, saved views) and a way to change it. A synced folder keeps it in its own item, so it follows the folder to other devices; the workspace root and folders this device does not sync keep it on this device.
 * Based on planneer@a73f6b2:frontend/src/lib/viewPreferences.ts
 *
 * Used by: the Drive stage, later the page folder and task views.
 */
import { useCallback, useMemo } from 'react';
import { toastError } from '@frameer/components';
import { readViewSettings, resolveViewSettings, type ResolvedView } from '@/items/viewSettings';
import type { ViewSettings } from '@/items/types';
import { useItemsStore } from '@/stores/itemsStore';
import { selectPrefs, useViewPrefsStore } from '@/stores/viewPrefsStore';

export function useViewSettings(containerId: string): { view: ResolvedView; update: (patch: Partial<ViewSettings>) => void } {
  const item = useItemsStore((s) => (containerId ? s.byId[containerId] : undefined));
  const prefs = useViewPrefsStore(selectPrefs(containerId));
  // The folder's own settings win. Until it has any (or while it is not synced yet), what this device remembers applies.
  const stored: unknown = item?.viewSettings ?? prefs;
  const pageFolder = Boolean(item?.index);

  const view = useMemo(() => resolveViewSettings({ pageFolder }, stored), [pageFolder, stored]);

  const update = useCallback(
    (patch: Partial<ViewSettings>) => {
      const next: ViewSettings = { ...readViewSettings(stored), ...patch };
      if (item) {
        useItemsStore.getState().updateItem(item.id, { viewSettings: next }).catch((error: unknown) => {
          toastError(error instanceof Error ? error.message : 'Could not save the view');
        });
      } else {
        useViewPrefsStore.getState().setPrefs(containerId, next);
      }
    },
    [stored, item, containerId],
  );

  return { view, update };
}
