/**
 * @file convert.ts
 * @description The two conversions between an inline picture and a drive file, as block edits of the page
 * (docs/api/versions.md): "Save to drive" asks for a folder (the destination picker), saves the `asset:<sha>` as
 * a file there (one request, no bytes copied) and swaps the image block for an embed of that file; "Make inline copy" swaps an
 * embedded image file for an image block that references the file's current content. Each swap is one undo step.
 * Used by: the image block (Save to drive), the embed block (Make inline copy).
 */
import type { Editor } from 'slate';
import { toastError } from '@frameer/components';
import { savedImageName } from '@/editor/plugins/image/imageProps';
import { hashOfAssetRef, inlineReferenceOfFile, saveInlineAssetToDrive } from '@/items/assets/convert';
import type { Item } from '@/items/types';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { replaceBlock, voidBlock } from './voidBlock';

/** A fresh embed block of an item, shown as a card. */
export function itemEmbedBlock(itemId: string) {
  return voidBlock('ItemEmbed', 'item-embed', { itemId, display: 'card' });
}

/** Asks where to save the picture, saves it there and swaps the block for an embed of the new file. */
export function requestSaveImageToDrive(editor: Editor, blockId: string, image: { src: string; name?: string | null }): void {
  if (!hashOfAssetRef(image.src)) {
    toastError('Only an uploaded image can be saved to the drive');
    return;
  }
  useDestinationPickerStore.getState().requestChoose('Save to drive', (parent) => {
    const workspace = useWorkspaceStore.getState().currentWorkspaceId;
    if (!workspace) {
      toastError('No workspace is selected');
      return;
    }
    void saveInlineAssetToDrive(image.src, { workspace, parent, name: savedImageName(image) }).then((file) => {
      if (file) replaceBlock(editor, blockId, [itemEmbedBlock(file.id)]);
    });
  });
}

/** Swaps an embed of an image file for an image block holding the file's current content. Resolves whether it worked. */
export async function makeInlineCopy(editor: Editor, blockId: string, file: Pick<Item, 'id' | 'name' | 'size'>): Promise<boolean> {
  const src = await inlineReferenceOfFile(file.id);
  if (!src) return false;
  replaceBlock(editor, blockId, [voidBlock('Image', 'image', { src, alt: '', name: file.name, size: file.size, fit: 'contain', sizes: { width: 650, height: 500 } })]);
  return true;
}
