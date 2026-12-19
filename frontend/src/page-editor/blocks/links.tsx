/**
 * @file links.tsx
 * @description The two link blocks, void, with their stored shapes:
 * - the link card (`InternalLink` / `internal-link`): an item (`linkedId`, `title`) or one task (`taskId`, `listId`, `title`), drawn by
 *   the shared InternalLinkCard (live name and kind, opened by a click or Enter; the stored title, dimmed, when it is not on this
 *   device). Its slash entry "Link to item" opens the item picker (items and tasks) under the caret. An inline link to an item is
 *   the `link` element with the url `/i/<id>` instead (the text helpers'); a line holding only a picked item is this card.
 * - the bookmark (`Bookmark` / `bookmark`): a web link drawn by the shared BookmarkCard (no metadata is fetched); an empty one shows
 *   "Add a link" (the "Add Link" dialog; `https://` is added when missing), and "No bookmark attached" on a read-only page.
 * Used by: blocks/index; `internalLinkBlock` and `taskLinkBlock` by the `@` and `[[` picker.
 */
/* eslint-disable react-refresh/only-export-components -- a block type module exports its definition, which holds its views (hot reload falls back to a full reload) */
import { caretAnchor } from '@/editor/setup/caretAnchor';
import { BookmarkCard } from '@/editor/plugins/bookmark/BookmarkCard';
import { InternalLinkCard } from '@/editor/plugins/internal-link/InternalLinkCard';
import { MediaPlaceholder } from '@/editor/plugins/shared/MediaPlaceholder';
import { ItemPicker, type PickedItem, type PickedTask } from '@/items/ItemPicker';
import { pageHostOf } from '../pageHost';
import type { SlashRunContext, VoidBlockDef, VoidRenderProps } from './contract';
import { blockIdAt, placeBlock } from './place';
import { setVoidProps, useVoidEditor, voidBlock, voidProps, voidValue } from './voidBlock';

const str = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** A link card to an item. */
export function internalLinkBlock(item: Pick<PickedItem, 'id' | 'name'>) {
  return voidBlock('InternalLink', 'internal-link', { linkedId: item.id, title: item.name });
}

/** A link card to one task (a mention): the task's id, its list and its title at the time. */
export function taskLinkBlock(task: Pick<PickedTask, 'id' | 'list' | 'title'>) {
  return voidBlock('InternalLink', 'internal-link', { taskId: task.id, listId: task.list, title: task.title });
}

function InternalLinkView({ block }: VoidRenderProps) {
  const props = voidProps(block);
  return (
    <div data-void-view="">
      <InternalLinkCard linkedId={str(props.linkedId)} taskId={str(props.taskId)} title={str(props.title)} />
    </div>
  );
}

/** "Link to item": the picker of items and tasks under the caret; the pick replaces the empty line, or goes after it. */
function pickLink(ctx: SlashRunContext): void {
  const host = pageHostOf(ctx.editor);
  if (!host) return;
  const line = blockIdAt(ctx.editor, ctx.path);
  const anchor = caretAnchor();
  host.open((close) => (
    <ItemPicker
      title="Link to an item or task"
      exclude={host.pageId}
      anchor={anchor}
      onClose={close}
      onPick={(item) => placeBlock(ctx.editor, line, internalLinkBlock(item))}
      onPickTask={(task) => placeBlock(ctx.editor, line, taskLinkBlock(task))}
    />
  ));
}

export const internalLink: VoidBlockDef = {
  kind: 'void',
  type: 'InternalLink',
  element: 'internal-link',
  emptyValue: () => voidValue('internal-link', { linkedId: '', taskId: '', listId: '', title: '' }),
  Render: InternalLinkView,
  slash: { title: 'Link to item', description: 'Link to a page, task list or file', group: 'Embeds', icon: 'line:copylink', aliases: ['mention', 'at', 'page link'], run: pickLink },
};

function BookmarkView({ block }: VoidRenderProps) {
  const { editor, readOnly } = useVoidEditor();
  const url = str(voidProps(block).url);
  return (
    <div data-void-view="" data-testid="bookmark-block">
      {url ? <BookmarkCard url={url} /> : <MediaPlaceholder type="bookmark" readOnly={readOnly} onMediaSelect={(result) => setVoidProps(editor, block.blockId, { url: result.url })} />}
    </div>
  );
}

export const bookmark: VoidBlockDef = {
  kind: 'void',
  type: 'Bookmark',
  element: 'bookmark',
  // Yoopta's bookmark plugin's fresh props (its undefined ones are not stored).
  emptyValue: () => voidValue('bookmark', { url: '', fetched: false, error: false }),
  Render: BookmarkView,
  shortcuts: { words: ['bookmark', 'link-preview'] },
  slash: { title: 'Bookmark', description: 'Save a link as visual bookmark', group: 'Media', icon: 'line:open', aliases: ['link', 'url', 'website', 'web'] },
};
