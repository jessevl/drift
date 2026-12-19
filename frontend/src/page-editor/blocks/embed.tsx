/**
 * @file embed.tsx
 * @description The item embed (`ItemEmbed` / `item-embed`, a void block, props `{ nodeType, itemId, display }` plus a base embed's
 * `viewId`, `height` and `overrides`, and an old page's inline PDF `src`, `name`, `size`), drawn by the shared ItemEmbedView: the
 * item as its type embeds it (a page or file card or preview, a task list completed in place, a base edited in place with its
 * overrides kept in the block, a smart folder evaluated live, a whiteboard edited in place), as a card, or as a link; "Make inline
 * copy" of an image file; Remove (the item stays). Its four slash entries:
 * - "Embed existing…": the item picker (also uploads a file beside the page);
 * - "Smart folder": the smart folder picker, with "New smart folder here…";
 * - "Database": the base picker, with "New database here…";
 * - "New whiteboard here": a whiteboard beside the page, embedded at once (offered while the whiteboard type can be shown).
 * What is made goes beside the page (in the page folder's parent when the page sits in a page folder, `folderBesidePage`).
 * Used by: blocks/index.
 */
/* eslint-disable react-refresh/only-export-components -- a block type module exports its definition, which holds its views (hot reload falls back to a full reload) */
import type { Editor } from 'slate';
import { toastError } from '@frameer/components';
import type { ItemEmbedElementProps } from '@/editor/plugins/item-embed/itemEmbedTypes';
import { ItemEmbedView } from '@/editor/plugins/item-embed/ItemEmbedView';
import { emptyBaseDoc } from '@/items/bases/types';
import { ItemPicker } from '@/items/ItemPicker';
import { uploadFileToDrive } from '@/items/assets/uploadToDrive';
import { folderBesidePage } from '@/items/pageFolders';
import { baseName, getTypeDef } from '@/items/registry';
import { emptySmartDoc } from '@/items/smartDoc';
import type { Item } from '@/items/types';
import { useItemsStore } from '@/stores/itemsStore';
import { useSmartUiStore } from '@/stores/smartUiStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { pageHostOf, type PageHost } from '../pageHost';
import type { SlashEntry, SlashRunContext, VoidBlockDef, VoidRenderProps } from './contract';
import { itemEmbedBlock, makeInlineCopy } from './convert';
import { blockIdAt, placeBlock } from './place';
import { removeBlock, setVoidProps, useVoidEditor, voidProps, voidValue } from './voidBlock';

function EmbedView({ block }: VoidRenderProps) {
  const { editor, readOnly } = useVoidEditor();
  const id = block.blockId;
  return (
    <div data-void-view="">
      <ItemEmbedView
        props={voidProps(block) as Partial<ItemEmbedElementProps>}
        readOnly={readOnly}
        onUpdate={(patch) => setVoidProps(editor, id, patch)}
        onRemove={() => removeBlock(editor, id)}
        onInlineCopy={(item) => void makeInlineCopy(editor, id, item)}
      />
    </div>
  );
}

/** Makes an item beside the page and embeds it where the menu was. */
function makeBeside(editor: Editor, host: PageHost, line: string | null, kind: 'whiteboard' | 'base' | 'smart'): void {
  const byId = useItemsStore.getState().byId;
  const page = byId[host.pageId];
  const parent = folderBesidePage(byId, host.pageId);
  if (!page || parent === null) return;
  const made =
    kind === 'whiteboard'
      ? { type: kind, name: `${baseName(page)} whiteboard`, parent }
      : kind === 'base'
        ? { type: kind, name: `${baseName(page)} database`, parent, doc: emptyBaseDoc() }
        : { type: kind, name: `${baseName(page)} smart folder`, parent, doc: emptySmartDoc() };
  useItemsStore
    .getState()
    .createItem(made)
    .then((item: Item) => {
      if (kind === 'smart') useSmartUiStore.getState().startEdit(item.id, { focusName: true });
      placeBlock(editor, line, itemEmbedBlock(item.id));
    })
    .catch((error: unknown) => toastError(error instanceof Error ? error.message : `Could not make the ${kind === 'base' ? 'database' : kind === 'smart' ? 'smart folder' : 'whiteboard'}`));
}

/** Uploads a file beside the page through the drive's pipeline (tray, conflicts) and embeds it once it exists. */
function uploadBeside(editor: Editor, host: PageHost, line: string | null, file: File): void {
  const workspace = useWorkspaceStore.getState().currentWorkspaceId;
  const parent = folderBesidePage(useItemsStore.getState().byId, host.pageId);
  if (!workspace || parent === null) return;
  uploadFileToDrive(file, { workspace, parent })
    .then((id) => placeBlock(editor, line, itemEmbedBlock(id)))
    .catch((error: unknown) => toastError(error instanceof Error ? error.message : 'Could not upload the file'));
}

type PickerMode = 'embed' | 'smart' | 'base';

const TITLES: Record<PickerMode, string> = { embed: 'Embed an item', smart: 'Embed a smart folder', base: 'Embed a base' };

/** A slash entry's `run` that opens the item picker of a mode; the pick is embedded where the menu was. */
const pick = (mode: PickerMode) => (ctx: SlashRunContext) => {
  const host = pageHostOf(ctx.editor);
  if (!host) return;
  const line = blockIdAt(ctx.editor, ctx.path);
  host.open((close) => (
    <ItemPicker
      title={TITLES[mode]}
      exclude={host.pageId}
      {...(mode === 'embed' ? { onUpload: (file: File) => uploadBeside(ctx.editor, host, line, file) } : {})}
      {...(mode === 'smart' ? { types: ['smart'] as const, creatable: false, footerAction: { label: 'New smart folder here…', onSelect: () => (close(), makeBeside(ctx.editor, host, line, 'smart')) } } : {})}
      {...(mode === 'base' ? { types: ['base'] as const, creatable: false, footerAction: { label: 'New database here…', onSelect: () => (close(), makeBeside(ctx.editor, host, line, 'base')) } } : {})}
      onClose={close}
      onPick={(item) => placeBlock(ctx.editor, line, itemEmbedBlock(item.id))}
    />
  ));
};

const newWhiteboard = (ctx: SlashRunContext) => {
  const host = pageHostOf(ctx.editor);
  if (host) makeBeside(ctx.editor, host, blockIdAt(ctx.editor, ctx.path), 'whiteboard');
};

const SLASH: readonly SlashEntry[] = [
  { title: 'Embed existing…', description: 'Show a page, task list, whiteboard or file here', group: 'Embeds', icon: 'line:quickview', aliases: ['embed', 'existing', 'file', 'item'], run: pick('embed') },
  { title: 'Smart folder', description: 'Show a live, saved question here', group: 'Embeds', icon: 'line:smartfolder', aliases: ['smart', 'query', 'saved search'], run: pick('smart') },
  { title: 'Database', description: 'Embed a database here, or make a new one next to this page', group: 'Embeds', icon: 'line:bases', aliases: ['base', 'db', 'table', 'database'], run: pick('base') },
  { title: 'New whiteboard here', description: 'Make a whiteboard next to this page and embed it', group: 'Embeds', icon: 'line:whiteboards', aliases: ['whiteboard', 'board', 'canvas', 'draw'], run: newWhiteboard, available: () => Boolean(getTypeDef('whiteboard').View) },
];

export const itemEmbed: VoidBlockDef = {
  kind: 'void',
  type: 'ItemEmbed',
  element: 'item-embed',
  emptyValue: () => voidValue('item-embed', { itemId: '', display: 'card' }),
  Render: EmbedView,
  slash: SLASH,
};
