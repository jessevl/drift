/**
 * @file sendFiles.ts
 * @description "Send" for photos and files: the phone's share sheet with the files themselves (Web Share API with `files`), so a picture goes straight into a chat or mail. Where the browser cannot share files (most desktops), or the sheet needs more time than the browser allows after the tap, the files are downloaded instead. Closing the sheet is an answer, not an error.
 * Used by: SelectionPill (photos), the item menu and the share dialog ("Send a copy" of one file).
 */
import { toastError } from '@frameer/components';
import { fetchItemBytes } from '@/api/downloadApi';
import { downloadItems } from '@/items/actions/operations';
import { hasBlob } from '@/items/registry';
import type { Item } from '@/items/types';

/** Past this many files or bytes a share sheet is the wrong tool (and memory is finite): the files download as one zip. */
const MAX_FILES = 20;
const MAX_BYTES = 150 * 1024 * 1024;

/** Whether this browser can hand files to a share sheet at all (a probe with a tiny file). */
export function canSendFiles(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files: [new File([''], 'probe.txt', { type: 'text/plain' })] });
  } catch {
    return false;
  }
}

/** Whether "Send a copy" is offered for this item: a real file this browser can hand to a share sheet, small enough to hold in memory. */
export function canSendCopy(item: Item): boolean {
  return hasBlob(item.type) && item.size > 0 && item.size <= MAX_BYTES && canSendFiles();
}

const isAbort = (error: unknown): boolean => error instanceof DOMException && error.name === 'AbortError';

/** Shares the files, or downloads them when sharing is not possible. Resolves when the sheet closed or the download started. */
export async function sendFiles(items: readonly Item[]): Promise<void> {
  const total = items.reduce((sum, item) => sum + item.size, 0);
  if (!canSendFiles() || items.length > MAX_FILES || total > MAX_BYTES) {
    downloadItems(items);
    return;
  }
  try {
    const files = await Promise.all(items.map(async (item) => new File([await fetchItemBytes(item.id)], item.name, { type: item.mime })));
    if (!navigator.canShare({ files })) {
      downloadItems(items);
      return;
    }
    await navigator.share({ files });
  } catch (error) {
    if (isAbort(error)) return;
    // The browser wants the tap to be recent when the sheet opens; after a long fetch it refuses. The files still go out.
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      downloadItems(items);
      return;
    }
    toastError('Could not send the files');
  }
}
