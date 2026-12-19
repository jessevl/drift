/**
 * @file filterEvent.ts
 * @description The window event that asks a task view's tools to open their Filter panel under an element: sent by the empty state's "Change filter", heard by `useTaskViewTools`.
 * Used by: FilteredEmpty, TaskViewTools.
 */
export const OPEN_FILTER_EVENT = 'drift:open-task-filter';
