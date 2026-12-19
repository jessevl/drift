/**
 * @file openInOfficeEditor.ts
 * @description Opens a Word, Excel or PowerPoint file in the document editor, which is the file's own view at `/i/<id>` (in Drift's stage, like a page). Quick Look, when it shows the file, closes first.
 * Used by: OfficeButton, QuickLookHeader.
 */
import { itemHref } from '@/items/hrefs';
import { useQuickLookStore } from '@/stores/quickLookStore';

export function openInOfficeEditor(id: string, push: (href: string) => void): void {
  useQuickLookStore.getState().close();
  push(itemHref(id));
}
