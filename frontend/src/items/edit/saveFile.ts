/**
 * @file saveFile.ts
 * @description Saves the text editor's content as a new version of the file, through the batch upload endpoint with `replace` against the version the editor opened. A save of a file that has changed since answers "conflict"; the editor then offers "Save as copy" or "Overwrite".
 * Based on docs/api/uploads.md (`ifVersion`)
 *
 * Used by: the text editor and the built-in office editor.
 */
import { postBatch } from '@/api/uploadsApi';
import type { Item } from '../types';

/** What to do with the text: a new version of the file, a copy next to it, or a new version whatever happened since. */
export type SaveMode = 'version' | 'copy' | 'overwrite';

export type SaveOutcome = { status: 'saved'; item: string; name: string } | { status: 'conflict' } | { status: 'error'; message: string };

export function saveTextFile(item: Item, text: string, mode: SaveMode, openedVersion: string): Promise<SaveOutcome> {
  return saveFileBytes(item, new File([text], item.name, { type: item.mime || 'text/plain' }), mode, openedVersion);
}

/** The same save for any bytes (the built-in office editor's OOXML): a new version, a copy, or an overwrite. */
export async function saveFileBytes(item: Item, file: File, mode: SaveMode, openedVersion: string): Promise<SaveOutcome> {
  try {
    const [result] = await postBatch(item.workspace, item.parent, mode === 'copy' ? 'suffix' : 'replace', [file], undefined, mode === 'version' ? openedVersion : undefined);
    if (!result) return { status: 'error', message: 'The server gave no answer' };
    if (result.status === 'error') return result.code === 409 ? { status: 'conflict' } : { status: 'error', message: result.error ?? 'The file could not be saved' };
    return { status: 'saved', item: result.item ?? item.id, name: result.name };
  } catch (error) {
    return { status: 'error', message: error instanceof Error ? error.message : 'The file could not be saved' };
  }
}
