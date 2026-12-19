/**
 * @file importRequestStore.ts
 * @description Which Drive file is waiting to be imported as a base ("Turn into a base…" on a spreadsheet or CSV file), drawn by the import wizard that ItemOverlays opens.
 * Used by: the item commands (the menu action), ItemOverlays, the bases import (ImportFromDrive).
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';

export interface ImportRequest {
  itemId: string;
  name: string;
  /** The folder of the file: the new base goes next to it. */
  parent: string;
  /** The workbook's sheet to read first (the spreadsheet editor's tab menu); the first sheet when left out. */
  sheet?: string;
}

interface ImportRequestState {
  request: ImportRequest | null;
  open: (request: ImportRequest) => void;
  close: () => void;
}

export const useImportRequestStore = create<ImportRequestState>()(
  devtools(
    (set) => ({
      request: null,
      open: (request) => set({ request }, false, 'open'),
      close: () => set({ request: null }, false, 'close'),
    }),
    { name: 'importRequestStore' },
  ),
);
