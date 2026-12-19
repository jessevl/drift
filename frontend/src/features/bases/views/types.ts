/**
 * @file types.ts
 * @description The props every non-grid view receives from the base view: the same document, view, visible fields and rows (already filtered, searched and sorted by the shared row source), the row actions with their undo stack, and the callbacks for opening a row and editing the document. A view supplies only layout and gestures.
 * Used by: the kanban, gallery, calendar, timeline and form views.
 */
import type { BaseDoc, BaseRow, FieldDef, ViewDef } from '@/items/bases/types';
import type { RowActions } from '../grid/useRowActions';
import type { WindowedCards } from './WindowJumpBar';

export interface ViewSurfaceProps {
  doc: BaseDoc;
  view: ViewDef;
  /** The fields the view shows (hidden ones left out), in order. */
  fields: FieldDef[];
  rows: BaseRow[];
  byId: Map<string, BaseRow>;
  actions: RowActions;
  readOnly: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  /** Set when the base is read in windows: cards jump to a row by number. */
  windowed?: WindowedCards;
  /** Opens a row in the expand panel. */
  onExpand: (rowId: string) => void;
  /** Changes the document (view settings are saved in it). */
  update: (change: (doc: BaseDoc) => BaseDoc) => void;
}
