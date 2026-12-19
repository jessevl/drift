/**
 * @file imageUpload.ts
 * @description How pictures get into image blocks of the page, through Drift's upload pipeline (editor/assets `storeImage`:
 * the file is checked (JPG, PNG, GIF or WebP, at most 50 MB), hashed and queued, the block gets its `asset:<sha>` reference at once,
 * online or not, and is shown at a size that fits, `imageProps`). An empty image block says "Uploading…" while its file is stored.
 * Several files (a paste, a drop, the phone's photo button) go in as blocks under the caret's block, the first one in place of
 * an empty paragraph (Drift's setup/media rule); a file that cannot be taken is reported and the others still go in.
 * Used by: the image block (its placeholder, its slash entry), and the paste, drop and phone-toolbar handlers of page-editor.
 */
import { useSyncExternalStore } from 'react';
import { Editor, Node, Path, Transforms } from 'slate';
import { toastError } from '@frameer/components';
import { IMAGE_TYPES, storeImage } from '@/editor/assets';
import { imageBlockProps } from '@/editor/plugins/image/imageProps';
import { currentBlock } from '../../commands';
import { isBlockElement, isVoidBlock, type BlockElement } from '../../types';
import { setVoidProps, voidBlock } from '../voidBlock';

// === The blocks whose file is being stored ===
const uploading = new Set<string>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Whether the image block with this id is storing its file. */
export function useImageUploading(blockId: string): boolean {
  return useSyncExternalStore(subscribe, () => uploading.has(blockId));
}

/** Stores the file and puts it in the image block with this id (keeping its fit and background); a failure is reported. */
export async function uploadIntoBlock(editor: Editor, blockId: string, file: File, keep?: { fit?: unknown; bgColor?: unknown }): Promise<void> {
  uploading.add(blockId);
  notify();
  try {
    const stored = imageBlockProps(await storeImage(file));
    setVoidProps(editor, blockId, { ...stored, fit: keep?.fit ?? 'contain', ...(keep?.bgColor ? { bgColor: keep.bgColor } : {}) });
  } catch (error) {
    toastError(error instanceof Error ? error.message : 'The image could not be added');
  } finally {
    uploading.delete(blockId);
    notify();
  }
}

/**
 * Opens the device's file chooser for images (one, or several), in the press that called it (a browser opens one only from a person's own click
 * or tap), and hands the chosen file over. Nothing happens when the person cancels.
 */
export function chooseImageFiles(multiple: boolean, onFiles: (files: File[]) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = IMAGE_TYPES.join(',');
  input.multiple = multiple;
  input.style.display = 'none';
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? []);
    input.remove();
    if (files.length > 0) onFiles(files);
  });
  input.addEventListener('cancel', () => input.remove());
  document.body.appendChild(input);
  input.click();
}

/** Where pictures go: under the block at `at` (else the caret's), or in place of it when it is an empty paragraph. */
function placeFor(editor: Editor, at?: Path): { at: Path; replace: boolean } {
  const node = at && Node.has(editor, at) ? Node.get(editor, at) : undefined;
  const entry = isBlockElement(node) && at ? ([node, at] as const) : currentBlock(editor);
  if (!entry) return { at: [editor.children.length], replace: false };
  const [block, path] = entry;
  const empty = block.blockType === 'Paragraph' && !isVoidBlock(block) && Node.string(block).trim() === '';
  return empty ? { at: path, replace: true } : { at: Path.next(path), replace: false };
}

/** A picture block for a stored image (centred). */
function pictureBlock(props: Record<string, unknown>): BlockElement {
  return voidBlock('Image', 'image', props, { align: 'center' });
}

/** Stores the images and inserts a block for each under the block at `at` (else the caret's). Failures are reported and the rest still go in. */
export async function insertImages(editor: Editor, files: readonly File[], at?: Path): Promise<void> {
  let place = placeFor(editor, at);
  for (const file of files) {
    try {
      const stored = imageBlockProps(await storeImage(file));
      const block = pictureBlock(stored);
      Editor.withoutNormalizing(editor, () => {
        if (place.replace && Node.has(editor, place.at) && isBlockElement(Node.get(editor, place.at))) Transforms.removeNodes(editor, { at: place.at });
        Transforms.insertNodes(editor, block, { at: place.at, select: false });
      });
      place = { at: Path.next(place.at), replace: false };
    } catch (error) {
      toastError(error instanceof Error ? error.message : `${file.name} could not be added`);
    }
  }
}
