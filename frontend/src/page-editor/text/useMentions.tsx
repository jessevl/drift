/**
 * @file useMentions.tsx
 * @description The `@` and `[[` link picker of the page. On a desktop the typed `@` (or both
 * brackets) stays in the text and the list under the caret filters by what follows it (setup/useMentionPicker
 * through a caret source); on a phone the character is taken and the picker opens as a sheet with its own field
 * ("Link to an item or task"). A pick on a line that holds nothing else makes the line a link card (an `InternalLink` block, drawn
 * by its registered type, or kept as it is stored until one is registered) and the caret goes to the line under it; anywhere else
 * the link goes in as text where the `@` was (`/i/<id>`, the item's name or the task's title), the caret after it. The triggers
 * arrive through Slate's `insertText` (withText's host), so a phone keyboard's composition reaches them too.
 * Used by: useTextChrome.
 */
import { useCallback, useMemo, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Editor, Node, Range, Transforms, type Point } from 'slate';
import { ReactEditor } from 'slate-react';
import { refocus } from '../keyHold';
import { findMentionTrigger } from '@/editor/setup/mentionTrigger';
import { useMentionPicker } from '@/editor/setup/useMentionPicker';
import { ItemPicker, type PickedItem, type PickedTask } from '@/items/ItemPicker';
import { shownName } from '@/items/registry';
import type { PanelAnchor } from '@/items/ui/anchor';
import { blockMapToSlate } from '../adapter';
import { currentBlock, leaveBlock } from '../commands';
import { newId } from '../ids';
import { isBlockElement, isVoidBlock } from '../types';
import { insertItemLink } from './links';
import { slateCaretSource } from './textKeys';
import type { TextHost } from './withText';

/** Where a pick goes: in place of the block (a line that holds nothing else), or as text at a point. */
type Target = { replace: string } | { inline: Point };

interface Options {
  editor: Editor & ReactEditor;
  itemId: string;
  areaRef: RefObject<HTMLElement | null>;
  readOnly: boolean;
  phone: boolean;
}

export interface Mentions {
  node: ReactNode;
  host: TextHost;
  /** The open desktop list's keys; true when used. */
  onKeyDown: (event: KeyboardEvent) => boolean;
}

/** The link card's stored props for an item or a task. */
function cardProps(pick: PickedItem | PickedTask): Record<string, unknown> {
  return 'title' in pick ? { taskId: pick.id, listId: pick.list, title: pick.title } : { linkedId: pick.id, title: pick.name };
}

/** Makes the block with `blockId` a link card; the caret goes to the empty line under it. */
function replaceWithCard(editor: Editor, blockId: string, pick: PickedItem | PickedTask): void {
  const index = editor.children.findIndex((node) => isBlockElement(node) && node.blockId === blockId);
  if (index < 0) return;
  const id = newId();
  const [card] = blockMapToSlate({ [id]: { id, type: 'InternalLink', meta: { order: 0, depth: 0 }, value: [{ id: newId(), type: 'internal-link', children: [{ text: '' }], props: { nodeType: 'void', ...cardProps(pick) } }] } }).nodes;
  if (!card) return;
  Editor.withoutNormalizing(editor, () => {
    Transforms.removeNodes(editor, { at: [index] });
    Transforms.insertNodes(editor, card, { at: [index] });
  });
  leaveBlock(editor, [index]);
}

/** Where `@` typed now would link: the whole line when it is an empty paragraph, else the caret. */
function targetHere(editor: Editor): Target | null {
  const entry = currentBlock(editor);
  const { selection } = editor;
  if (!entry || !selection || isVoidBlock(entry[0])) return null;
  if (entry[0].blockType === 'Paragraph' && Node.string(entry[0]) === '') return { replace: entry[0].blockId };
  return { inline: Range.start(selection) };
}

/** The text before the caret in its text node. */
function textBefore(editor: Editor): string {
  const { selection } = editor;
  if (!selection || !Range.isCollapsed(selection)) return '';
  const leaf = Node.get(editor, selection.anchor.path);
  return 'text' in leaf && typeof leaf.text === 'string' ? leaf.text.slice(0, selection.anchor.offset) : '';
}

export function useMentions({ editor, itemId, areaRef, readOnly, phone }: Options): Mentions {
  const caret = useMemo(() => slateCaretSource(editor), [editor]);
  const mention = useMentionPicker({ caret, areaRef, enabled: !readOnly && !phone });
  // A phone's picker: its own field, the target taken when the trigger was typed.
  const [sheet, setSheet] = useState<{ target: Target; anchor: PanelAnchor | undefined } | null>(null);

  const put = useCallback(
    (pick: PickedItem | PickedTask, target: Target | null) => {
      if (!target) return;
      if ('replace' in target) replaceWithCard(editor, target.replace, pick);
      else insertItemLink(editor, pick.id, 'title' in pick ? pick.title : shownName(pick.name, pick.type), target.inline);
      refocus(editor);
    },
    [editor],
  );

  const host = useMemo<TextHost>(
    () => ({
      beforeText: (text) => {
        if (readOnly || !phone) return false;
        const before = textBefore(editor);
        if (text === '@' && findMentionTrigger(`${before}@`)?.start === before.length) {
          setSheet({ target: targetHere(editor) ?? { inline: editor.selection?.anchor ?? Editor.end(editor, []) }, anchor: undefined });
          return true;
        }
        if (text === '[' && before.endsWith('[')) {
          // The first bracket is taken back out: the picker has its own field.
          Transforms.delete(editor, { distance: 1, unit: 'character', reverse: true });
          setSheet({ target: targetHere(editor) ?? { inline: editor.selection?.anchor ?? Editor.end(editor, []) }, anchor: undefined });
          return true;
        }
        return false;
      },
      afterText: (text) => {
        if (readOnly || phone) return;
        if (text === '@' || (text === '[' && textBefore(editor).endsWith('[['))) mention.arm();
      },
    }),
    [editor, readOnly, phone, mention],
  );

  /** The desktop list's pick: the typed `@text` goes, the link takes its place. */
  const pickTyped = (pick: PickedItem | PickedTask) => {
    const open = mention.open;
    if (!open) return;
    mention.takeTyped();
    const target: Target | null = open.target.replaceBlockId ? { replace: open.target.replaceBlockId } : open.target.inline ? { inline: open.target.inline.point } : null;
    mention.close();
    put(pick, target);
  };

  const node = (
    <>
      {mention.open && !sheet ? (
        <ItemPicker
          title="Link to an item or task"
          exclude={itemId}
          anchor={mention.open.anchor}
          driven={{ query: mention.open.query, register: mention.registerKeys, onMatches: mention.report }}
          onClose={mention.close}
          onPickTask={pickTyped}
          onPick={pickTyped}
        />
      ) : null}
      {sheet ? (
        <ItemPicker
          title="Link to an item or task"
          exclude={itemId}
          anchor={sheet.anchor}
          onClose={() => {
            setSheet(null);
            refocus(editor);
          }}
          onPickTask={(task) => {
            setSheet(null);
            put(task, sheet.target);
          }}
          onPick={(item) => {
            setSheet(null);
            put(item, sheet.target);
          }}
        />
      ) : null}
    </>
  );

  return { node, host, onKeyDown: mention.onKeyDown };
}

