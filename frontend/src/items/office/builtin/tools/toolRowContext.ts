/**
 * @file toolRowContext.ts
 * @description What the tool row's pieces share: how to hand the focus back to the document after a tool ran (each editor knows its own focus target).
 * Used by: ToolRow (provides it) and the tool pieces (parts.tsx).
 */
import { createContext, useContext } from 'react';

export interface ToolRowValue {
  /** Puts the focus back in the document, where the selection is. */
  refocus: () => void;
}

export const ToolRowContext = createContext<ToolRowValue>({ refocus: () => undefined });

export function useToolRow(): ToolRowValue {
  return useContext(ToolRowContext);
}
