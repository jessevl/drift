/**
 * @file useAddTool.tsx
 * @description The drive's add button in the docked bar: a coral split pill (the new drawing, whose plus turns on hover) whose main action makes a folder here and whose chevron opens the add menu (CreateHost's panel: where, then what), starting in this folder.
 * Based on planneer@a73f6b2:frontend/src/components/layout/FloatingActionBar.tsx (the create menu)
 *
 * Used by: ChildrenView.
 */
import { useMemo } from 'react';
import { mainActionOf } from '@/app/shell/createActions';
import { useCreate } from '@/app/shell/useCreate';
import type { StageTool } from '@frameer/shell/stageTools';
import { useCreateSheetStore } from '@/stores/createSheetStore';

/** The add tool for a folder. */
export function useAddTool(containerId: string): StageTool {
  const { run } = useCreate();
  const open = useCreateSheetStore((s) => s.open);
  return useMemo<StageTool>(
    () => ({
      id: 'add',
      label: 'New folder',
      text: 'New',
      motion: 'new',
      desktopOnly: true,
      onClick: () => void run(mainActionOf('drive'), { parent: containerId }),
      split: { label: 'More create options', onClick: (anchor) => useCreateSheetStore.getState().show({ anchor }), open },
    }),
    [run, containerId, open],
  );
}
