/**
 * @file baseRecordStore.ts
 * @description What the open base shares with the side panel: the rows its view shows (for "4 of 10" and the arrows), which record is open, which field is open (an existing field, or a new one being made, maybe next to a column) and which settings are open (a view's, or a dashboard block's). The base view publishes and reads it; the panel, which lives in the shell, reads and steps. One base is open at a time.
 * Used by: the base view, the grid header, the base toolbar, the chart, pivot and dashboard views, and the base side panel.
 *
 * The panel shows one thing: the open field or settings if there are any, else the open record, else "About this base".
 * A field and settings replace each other and both keep the record underneath, so closing them (Esc, the back arrow)
 * returns to it; opening a record closes them, so nothing stacks.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { BaseRow } from '@/items/bases/types';

/** Where a new field goes: next to a column (Insert left or right), or at the end of the schema. */
export interface NewFieldPlace {
  next: string;
  side: 'left' | 'right';
}

/** The field the panel shows: an existing one, or the form of a new one. */
export type OpenField = { kind: 'field'; id: string } | { kind: 'new'; place?: NewFieldPlace };

/** A part of a view's settings that an entry point scrolls to (Customize › Layout, Fields, Colors). */
export type SettingsSection = 'layout' | 'fields' | 'colors';

/** The settings the panel shows: a whole view's (a chart's, a pivot's, or the layout, fields and colors of the others), or one dashboard block's. */
export type OpenSettings = { kind: 'view'; viewId: string; section?: SettingsSection } | { kind: 'block'; viewId: string; blockId: string };

interface BaseRecordState {
  /** The base the rest belongs to, or null when no base is open. */
  baseId: string | null;
  /** The rows of the open view, in display order. */
  rows: BaseRow[];
  /** The record the panel shows (under an open field), or null for the base's own "About" page. */
  openRowId: string | null;
  /** The field the panel shows over the record or About, or null. */
  field: OpenField | null;
  /** The settings the panel shows over the record or About, or null (never at the same time as a field). */
  settings: OpenSettings | null;
  /** The base view announces itself and its rows. */
  publish: (baseId: string, rows: BaseRow[]) => void;
  /** The base view left: forget everything about it. */
  release: (baseId: string) => void;
  /** Opens a record (or About, with null); an open field or settings close. */
  open: (rowId: string | null) => void;
  /** Opens a field, or the new-field form, over the record or About; open settings close. */
  openField: (field: OpenField) => void;
  /** Closes the field: the panel returns to the record if one is open, else to About. */
  closeField: () => void;
  /** Opens a view's or a block's settings over the record or About; an open field closes. */
  openSettings: (settings: OpenSettings) => void;
  /** Closes the settings: the panel returns to the record if one is open, else to About. */
  closeSettings: () => void;
}

export const useBaseRecordStore = create<BaseRecordState>()(
  devtools(
    (set) => ({
      baseId: null,
      rows: [],
      openRowId: null,
      field: null,
      settings: null,
      publish: (baseId, rows) => set((s) => (s.baseId === baseId ? { rows } : { baseId, rows, openRowId: null, field: null, settings: null }), false, 'publish'),
      release: (baseId) => set((s) => (s.baseId === baseId ? { baseId: null, rows: [], openRowId: null, field: null, settings: null } : s), false, 'release'),
      open: (openRowId) => set({ openRowId, field: null, settings: null }, false, 'open'),
      openField: (field) => set({ field, settings: null }, false, 'openField'),
      closeField: () => set({ field: null }, false, 'closeField'),
      openSettings: (settings) => set({ settings, field: null }, false, 'openSettings'),
      closeSettings: () => set({ settings: null }, false, 'closeSettings'),
    }),
    { name: 'BaseRecordStore' },
  ),
);

