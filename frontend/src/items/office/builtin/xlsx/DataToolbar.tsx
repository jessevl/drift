/**
 * @file DataToolbar.tsx
 * @description The spreadsheet editor's own chrome: the formula bar with Drift's Data group at its end (sort A to Z, sort Z to A, fill down, fill right). The formatting tools are Drift's tool row under the docked bar (XlsxTools), not the package's rail. The Data buttons are the package's toolbar buttons bound to the data plugin's commands, so they look and disable like the formula bar's own controls.
 *
 * Rendered inside XlsxEditor (its `toolbar` prop), so the command hooks reach the editor.
 * Used by: XlsxPane.
 */
import { EditorToolbar, ToolbarCommandButton, ToolbarGroup } from '@betteroffice/xlsx-react';
import { ArrowDownToLine } from '@/items/icons/lucide';
import { DATA_PLUGIN_ID } from './dataPlugin';

const id = (local: string) => `plugin:${DATA_PLUGIN_ID}/${local}` as const;

/** "A→Z" as a two-line glyph: no sort icon exists in Drift's line set. */
function SortGlyph({ from, to }: { from: string; to: string }) {
  return (
    <span aria-hidden="true" className="flex items-center gap-[1px] text-[11px] font-semibold leading-none">
      {from}
      <span className="text-[10px]">→</span>
      {to}
    </span>
  );
}

export function DataToolbar() {
  return (
    <EditorToolbar mode="commands">
      <div className="flex min-w-0 items-center" data-testid="xlsx-data-row">
        <EditorToolbar.FormulaBar style={{ flex: 1, minWidth: 0 }} />
        <ToolbarGroup label="Data">
          <ToolbarCommandButton id={id('sortAscending')} label="Sort A to Z">
            <SortGlyph from="A" to="Z" />
          </ToolbarCommandButton>
          <ToolbarCommandButton id={id('sortDescending')} label="Sort Z to A">
            <SortGlyph from="Z" to="A" />
          </ToolbarCommandButton>
          <ToolbarCommandButton id={id('fillDown')} label="Fill down">
            <ArrowDownToLine className="h-4 w-4" aria-hidden="true" />
          </ToolbarCommandButton>
          <ToolbarCommandButton id={id('fillRight')} label="Fill right">
            <ArrowDownToLine className="h-4 w-4 -rotate-90" aria-hidden="true" />
          </ToolbarCommandButton>
        </ToolbarGroup>
      </div>
    </EditorToolbar>
  );
}
