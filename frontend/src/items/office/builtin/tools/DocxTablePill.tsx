/**
 * @file DocxTablePill.tsx
 * @description The pill of a Word table, shown while the caret is in one: insert rows and columns, merge and split cells, cell fill, borders (presets, line style, colour and width), table style (Word's built-in styles drawn as small tables) and More (delete, cell alignment, no wrap, row height, column widths, header row, table alignment, gridlines, select, properties). Every tool runs the editor's table actions.
 * Used by: DocxPane.
 */
import { useState } from 'react';
import type { DocxTableAction } from '@betteroffice/docx-react';
import type { LineName } from '@frameer/icons/LineIcon';
import { borderEntries } from './commonEntries';
import { TABLE_STYLES } from './docxTableStyles';
import { CustomNumberRow, GridButton, MenuGrid } from './menu';
import type { MenuEntry } from './menuKit';
import { ObjectPill, PillRule } from './ObjectPill';
import type { LineStyle } from './panels';
import { ColorTool, ToolButton, ToolMenu, ToolPopover } from './parts';
import { useCommandState } from './useCommandState';
import type { DocxStore } from '../boContract';

/** Word's border styles by the menu's names. */
const WORD_STYLE: Record<LineStyle, string> = { solid: 'single', dashed: 'dashed', dotted: 'dotted', double: 'double' };
/** Border widths in points; Word stores eighths of a point. */
const WIDTHS = [0.5, 1, 1.5, 2, 3];
/** Twips in a centimetre. */
const TWIPS_PER_CM = 567;

const PRESETS: ReadonlyArray<{ action: DocxTableAction & string; label: string; icon: LineName }> = [
  { action: 'borderAll', label: 'All borders', icon: 'borderall' },
  { action: 'borderOutside', label: 'Outside borders', icon: 'borderouter' },
  { action: 'borderInside', label: 'Inside borders', icon: 'borderinner' },
  { action: 'borderNone', label: 'No borders', icon: 'borderclear' },
  { action: 'borderTop', label: 'Top border', icon: 'bordertop' },
  { action: 'borderBottom', label: 'Bottom border', icon: 'borderbottom' },
  { action: 'borderLeft', label: 'Left border', icon: 'borderleft' },
  { action: 'borderRight', label: 'Right border', icon: 'borderright' },
];

/** A table style drawn as a small table: its header colour, grid and bands. */
function StyleSwatch({ head, grid, banded }: { head: string | null; grid: boolean; banded: boolean }) {
  return (
    <span className={`flex h-10 w-[58px] flex-col rounded-[6px] bg-[var(--paper)] p-1 ${grid ? 'shadow-[inset_0_0_0_1px_var(--line-2)]' : 'shadow-[inset_0_0_0_1px_var(--line)]'}`}>
      {[0, 1, 2, 3].map((row) => (
        <span key={row} className={`h-[7px] border-b border-[var(--line)] ${row > 0 && banded && row % 2 ? 'bg-[var(--paper-3)]' : ''}`} style={row === 0 && head ? { background: head } : undefined} />
      ))}
    </span>
  );
}

function TableStyles({ run, close }: { run: (action: DocxTableAction) => void; close: () => void }) {
  return (
    <MenuGrid label="Table style" cols={4} className="gap-x-1.5 gap-y-2.5 px-1 py-2">
      {TABLE_STYLES.map((style) => (
        <GridButton
          key={style.id}
          label={style.name}
          className="h-auto flex-col gap-1 py-1"
          onClick={() => {
            run({ type: 'applyTableStyle', styleId: style.id });
            close();
          }}
        >
          <StyleSwatch head={style.head} grid={style.grid} banded={style.banded} />
          <span aria-hidden="true" className="w-[62px] text-center text-[9.5px] leading-tight text-[var(--ink-2)]">
            {style.name}
          </span>
        </GridButton>
      ))}
    </MenuGrid>
  );
}

export function DocxTablePill({ store, refocus }: { store: DocxStore | null; refocus: () => void }) {
  const inTable = useCommandState(store, (s) => s.getState('tableAction', 'addRowAbove').enabled, false);
  const value = useCommandState(store, (s) => s.getState('tableAction').value, null);
  const canMerge = useCommandState(store, (s) => s.getState('tableAction', 'mergeCells').enabled, false);
  const canSplit = useCommandState(store, (s) => s.getState('tableAction', 'splitCell').enabled, false);
  const gridlines = useCommandState(store, (s) => s.getState('tableGridlines').active === true, false);
  const [style, setStyle] = useState<LineStyle>('solid');
  const [width, setWidth] = useState(1);
  if (!inTable) return null;
  const run = (action: DocxTableAction) => void store?.execute('tableAction', action);
  const color = value?.borderColor ? `#${value.borderColor}` : null;
  const borders = () =>
    borderEntries({
      presets: PRESETS.map((preset) => ({ id: preset.action, label: preset.label, icon: preset.icon, run: () => run(preset.action) })),
      style,
      onStyle: (next) => {
        setStyle(next);
        run({ type: 'cellBorder', side: 'all', style: WORD_STYLE[next], size: width * 8, color: value?.borderColor ?? '000000' });
      },
      color,
      onColor: (hex) => run({ type: 'borderColor', color: hex.replace('#', '').toUpperCase() }),
      widths: {
        points: WIDTHS,
        now: width,
        onWidth: (points) => {
          setWidth(points);
          run({ type: 'borderWidth', size: points * 8 });
        },
      },
    });
  const align = (key: 'top' | 'center' | 'bottom', label: string, icon: LineName): MenuEntry => ({ id: `valign-${key}`, label, line: icon, onClick: () => run({ type: 'cellVerticalAlign', align: key }) });
  const justify = (key: 'left' | 'center' | 'right', label: string, icon: LineName): MenuEntry => ({ id: `talign-${key}`, label, line: icon, checked: (value?.justification ?? 'left') === key, onClick: () => run({ type: 'tableProperties', props: { justification: key } }) });
  const more = (): MenuEntry[] => [
    { id: 'delrow', label: 'Delete row', line: 'rowdelete', onClick: () => run('deleteRow') },
    { id: 'delcol', label: 'Delete column', line: 'coldelete', onClick: () => run('deleteColumn') },
    { id: 'deltable', label: 'Delete table', line: 'trash', onClick: () => run('deleteTable') },
    { id: 'valign', label: 'Cell vertical alignment', line: 'valignmiddle', divider: true, children: [align('top', 'Top', 'valigntop'), align('center', 'Middle', 'valignmiddle'), align('bottom', 'Bottom', 'valignbottom')] },
    { id: 'nowrap', label: 'No wrap in cell', line: 'nowrap', onClick: () => run({ type: 'toggleNoWrap' }) },
    {
      id: 'rowheight',
      label: 'Row height…',
      line: 'rowheight',
      children: [
        {
          id: 'rowheight-field',
          node: (close) => <CustomNumberRow label="Set the row height…" field="Row height in centimetres" unit="cm" initial="1" min={0.1} max={50} onApply={(cm) => run({ type: 'rowHeight', height: Math.round(cm * TWIPS_PER_CM), rule: 'atLeast' })} close={close} />,
        },
      ],
    },
    { id: 'distribute', label: 'Distribute columns evenly', line: 'spacex', onClick: () => run({ type: 'distributeColumns' }) },
    { id: 'autofit', label: 'Fit columns to contents', line: 'widen', onClick: () => run({ type: 'autoFitContents' }) },
    { id: 'header', label: 'Header row', line: 'headerrow', divider: true, onClick: () => run({ type: 'toggleHeaderRow' }) },
    { id: 'talign', label: 'Table alignment', line: 'aligncenter', children: [justify('left', 'Left', 'alignleft'), justify('center', 'Centre', 'aligncenter'), justify('right', 'Right', 'alignright')] },
    { id: 'gridlines', label: 'Show gridlines', line: 'grid3', checked: gridlines, onClick: () => void store?.execute('tableGridlines', null) },
    { id: 'select', label: 'Select table', line: 'select', onClick: () => run('selectTable') },
    { id: 'props', label: 'Table properties…', line: 'sliders', divider: true, onClick: () => run({ type: 'openTableProperties' }) },
  ];
  return (
    <ObjectPill label="Table" refocus={refocus} testId="docx-table-pill">
      <ToolButton pill icon="insertabove" label="Insert row above" onRun={() => run('addRowAbove')} />
      <ToolButton pill icon="rowbelow" label="Insert row below" onRun={() => run('addRowBelow')} />
      <ToolButton pill icon="colleft" label="Insert column left" onRun={() => run('addColumnLeft')} />
      <ToolButton pill icon="colright" label="Insert column right" onRun={() => run('addColumnRight')} />
      <PillRule />
      <ToolButton pill icon="mergecells" label="Merge cells" disabled={!canMerge} onRun={() => run('mergeCells')} />
      <ToolButton pill icon="splitcells" label="Split cell" disabled={!canSplit} onRun={() => run('splitCell')} />
      <PillRule />
      <ColorTool
        pill
        icon="droplets"
        label="Cell fill"
        color={value?.fillColor ? `#${value.fillColor}` : null}
        noneLabel="No fill"
        onNone={() => run({ type: 'cellFillColor', color: null })}
        onPick={(hex) => run({ type: 'cellFillColor', color: hex.replace('#', '').toUpperCase() })}
      />
      <ToolMenu pill label="Borders" icon="borderall" panelClass="w-[280px]" entries={borders} />
      <ToolPopover pill label="Table style" icon="headerrow" panelClass="w-[306px]">
        {(close) => <TableStyles run={run} close={close} />}
      </ToolPopover>
      <PillRule />
      <ToolMenu pill bare label="More table tools" icon="more" panelClass="w-[296px]" entries={more} />
    </ObjectPill>
  );
}
