/**
 * @file StatusBar.tsx
 * @description The strip under the grid, shown only when it has something to say (the row count is in the stage status line): how many rows are loaded while a large base is still coming in, an offline note, and a summary of the selection (count, and the sum and average of every number in it, statusSummary.ts).
 * Used by: the base view.
 */
import { selectionSummary, type SelectedBlock } from './statusSummary';

interface Props {
  loaded?: string;
  offline: boolean;
  /** The selected ranges as blocks of rows and fields. */
  selection: SelectedBlock[] | null;
}

export function StatusBar({ loaded, offline, selection }: Props) {
  const summary = selection ? selectionSummary(selection) : '';
  if (!loaded && !summary && !offline) return null;
  return (
    <div className="flex items-center gap-3 px-1 text-xs text-[var(--ink-2)]" data-testid="base-status">
      {loaded ? <span>{loaded}</span> : null}
      {summary ? <span>{summary}</span> : null}
      {offline ? <span>Offline: showing the rows on this device</span> : null}
    </div>
  );
}
