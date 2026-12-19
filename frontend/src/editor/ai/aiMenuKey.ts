/**
 * @file aiMenuKey.ts
 * @description The AI menu's key: Ctrl+J (Cmd+J on a Mac).
 * Used by: AiPagePanel.
 */
export const isAiMenuKey = (event: KeyboardEvent) => (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'j';
