/**
 * @file officeSupport.ts
 * @description Which files open in the document editor (the built-in, in-browser one): Word, Excel and PowerPoint files (.docx, .xlsx, .pptx). Pure, so the menus, the file view and the tests share one answer.
 * Based on docs/api/office.md
 *
 * Used by: the file view, the item menu, Quick Look, the built-in editor.
 */
import { editorKindOf } from '../edit/editable';
import { hasBlob } from '../registry';
import { builtinKindOfExtension } from './builtin/builtinKind';
import type { Item } from '../types';

/** Lower-case extension without the dot, or '' when there is none. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : '';
}

/**
 * Whether the document editor opens the file. Other formats (ODF, legacy .doc/.xls/.ppt, PDF) have their preview and a
 * download only. Files Drift's own text editor opens are never offered, so two editors never compete for one file.
 */
export function opensInOfficeEditor(item: Pick<Item, 'name' | 'type' | 'mime' | 'size'>): boolean {
  if (!hasBlob(item.type)) return false;
  if (editorKindOf(item) === 'text') return false;
  return builtinKindOfExtension(extensionOf(item.name)) !== null;
}

/** Comma-separated names for a tooltip; people without a name are "Someone". */
export function editorNames(editors: ReadonlyArray<{ name: string }>): string {
  return editors.map((editor) => editor.name || 'Someone').join(', ');
}
