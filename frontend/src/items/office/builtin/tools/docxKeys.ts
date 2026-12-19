/**
 * @file docxKeys.ts
 * @description Word actions the editor's async API has no command for, sent as the key the person would press: Delete (the selected picture or text) goes to the editor's text input, which holds the focus while something is selected; and the row's Comment popover, opened by its button.
 * Used by: DocxPicturePill, DocxContextMenu, DocxTools.
 */
import type { DocxEditorRef } from '@betteroffice/docx-react';
import { DOCX_DELETE_KEY, DOCX_DOM } from '../boContract';

export function pressDelete(api: DocxEditorRef | null): void {
  api?.focus();
  const input = document.querySelector<HTMLElement>(DOCX_DOM.textInput) ?? document.activeElement;
  for (const type of ['keydown', 'keyup'] as const) input?.dispatchEvent(new KeyboardEvent(type, { ...DOCX_DELETE_KEY, bubbles: true, cancelable: true }));
}

/** Opens the row's Comment popover (Insert → Comment, the text's menu, Ctrl Alt M from a menu). */
export function openComment(): void {
  document.querySelector<HTMLButtonElement>('[data-testid="docx-comment-tool"]')?.click();
}
