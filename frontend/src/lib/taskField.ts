/**
 * @file taskField.ts
 * @description The slot through which Home gets the tasks feature's quick-add field without importing the feature: the route provides a render function, Home renders it when the omnibox line reads as a task. Without a provider Home keeps its plain field.
 * Used by: the Home omnibox (reads), the Home route (provides).
 */
import { createContext, useContext, type ReactNode } from 'react';

export interface TaskFieldProps {
  /** What was typed after the "task" word, which the field starts with. */
  seed: string;
  /** Backspace in the emptied field: back to the search field. */
  onExit: () => void;
  /** The task was added. */
  onAdded: () => void;
}

/** Draws the field. A function rather than a component, so Home can call it from its render. */
export type RenderTaskField = (props: TaskFieldProps) => ReactNode;

export const TaskFieldContext = createContext<RenderTaskField | null>(null);

export function useTaskField(): RenderTaskField | null {
  return useContext(TaskFieldContext);
}
