/**
 * @file docxTableStyles.ts
 * @description Word's built-in table styles the editor can apply, with what their small drawing in the Table style menu shows: the header row's colour (a document colour from the theme), whether the grid is drawn and whether rows are banded.
 * Used by: DocxTablePill.
 */
import { THEME } from './paletteData';

export interface TableStyleLook {
  id: string;
  name: string;
  /** The header row's fill: a theme colour, or none. */
  head: string | null;
  grid: boolean;
  banded: boolean;
}

const [, , paper, , accent1, accent2, accent3, , accent5, accent6] = THEME;
const ink = THEME[0];

export const TABLE_STYLES: readonly TableStyleLook[] = [
  { id: 'TableNormal', name: 'Normal Table', head: null, grid: false, banded: false },
  { id: 'TableGrid', name: 'Table Grid', head: null, grid: true, banded: false },
  { id: 'TableGridLight', name: 'Grid Table Light', head: null, grid: true, banded: false },
  { id: 'PlainTable1', name: 'Plain Table 1', head: paper ?? null, grid: false, banded: false },
  { id: 'PlainTable2', name: 'Plain Table 2', head: paper ?? null, grid: false, banded: true },
  { id: 'PlainTable3', name: 'Plain Table 3', head: null, grid: false, banded: false },
  { id: 'PlainTable4', name: 'Plain Table 4', head: null, grid: false, banded: true },
  { id: 'GridTable1Light-Accent1', name: 'Grid Table 1 Light', head: null, grid: true, banded: false },
  { id: 'GridTable4-Accent1', name: 'Grid Table 4 Accent 1', head: accent1 ?? null, grid: true, banded: false },
  { id: 'GridTable5Dark-Accent1', name: 'Grid Table 5 Dark', head: ink ?? null, grid: false, banded: true },
  { id: 'ListTable3-Accent2', name: 'List Table 3 Accent 2', head: accent2 ?? null, grid: false, banded: false },
  { id: 'ListTable4-Accent3', name: 'List Table 4 Accent 3', head: accent3 ?? null, grid: false, banded: false },
  { id: 'GridTable4-Accent5', name: 'Grid Table 4 Accent 5', head: accent5 ?? null, grid: true, banded: false },
  { id: 'GridTable4-Accent6', name: 'Grid Table 4 Accent 6', head: accent6 ?? null, grid: true, banded: false },
];
