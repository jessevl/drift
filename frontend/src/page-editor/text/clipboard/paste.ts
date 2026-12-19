/**
 * @file paste.ts
 * @description A paste (or a drop) into the page, with Drift's rules: pictures go to the picture block's own insert; inside a code
 * block the text goes in as it is; a web address pasted over selected text links it; Drift's own copied blocks
 * come back as blocks, and a copied part of one line goes in at the caret; HTML from another app becomes blocks
 * (htmlToBlocks); Markdown becomes blocks and plain text a paragraph per run of lines (Drift's markdownBlocks). One paragraph goes in
 * at the caret, inside the line; several blocks go in place of an empty line, or after the line the caret is in. Pasted blocks get
 * fresh ids, the caret ends after what was pasted, and the whole paste is one undo step.
 * Used by: withText.
 */
import { Editor, Element, Node, Range, Transforms, type Descendant, type Path } from 'slate';
import { HistoryEditor } from 'slate-history';
import { looksLikeMarkdown, markdownToBlocks, plainTextToBlocks } from '@/editor/setup/markdownBlocks';
import { blockMapToSlate, type BlockMap } from '../../adapter';
import { BLOCK_TYPES } from '../../blocks';
import { currentBlock } from '../../commands';
import { newId } from '../../ids';
import { isBlockElement, isContentElement, isVoidBlock, type BlockElement } from '../../types';
import { linkUrlOf, wrapLink } from '../links';
import { freshIds, readBlocks } from './driftClipboard';
import { SLATE_FRAGMENT } from './copy';
import { htmlToBlocks, type StoredBlockData } from './htmlToBlocks';

/** The page's nodes for stored blocks (unregistered types become void blocks that keep their value). */
function nodesOf(blocks: readonly StoredBlockData[]): BlockElement[] {
  const map: BlockMap = {};
  blocks.forEach((block, order) => {
    map[block.id] = { ...block, meta: { ...block.meta, order } };
  });
  return blockMapToSlate(map).nodes;
}

/** Whether a block holds no text and is not a picture or another void. */
const isEmptyLine = (node: unknown): boolean => isBlockElement(node) && !isVoidBlock(node) && Node.string(node).trim() === '';

/** Puts blocks in place of the empty line the caret is on, else after the line; the caret goes to the end of the last one. */
export function insertBlocks(editor: Editor, nodes: readonly BlockElement[]): void {
  if (nodes.length === 0) return;
  if (editor.selection && Range.isExpanded(editor.selection)) Editor.deleteFragment(editor);
  const entry = currentBlock(editor);
  const index = entry ? (entry[1][0] ?? 0) : editor.children.length - 1;
  const replace = entry ? isEmptyLine(entry[0]) && editor.children.length > 0 : false;
  const at = replace ? index : index + 1;
  Editor.withoutNormalizing(editor, () => {
    if (replace) Transforms.removeNodes(editor, { at: [index] });
    Transforms.insertNodes(editor, [...nodes], { at: [at] });
  });
  const lastPath = [at + nodes.length - 1];
  Transforms.select(editor, Editor.end(editor, lastPath));
}

/** Puts inline content (text, links) in at the caret, the caret after it. */
function insertInline(editor: Editor, children: readonly Descendant[]): void {
  if (editor.selection && Range.isExpanded(editor.selection)) Editor.deleteFragment(editor);
  const entry = currentBlock(editor);
  if (entry && isVoidBlock(entry[0])) {
    insertBlocks(editor, nodesOf([{ id: newId(), type: 'Paragraph', meta: { order: 0, depth: 0 }, value: [{ id: newId(), type: 'paragraph', children, props: { nodeType: 'block' } }] }]));
    return;
  }
  Transforms.insertNodes(editor, children as Node[], { select: true });
}

/** Blocks or, for a single paragraph, its inline content at the caret. */
function insertPasted(editor: Editor, blocks: readonly StoredBlockData[]): boolean {
  if (blocks.length === 0) return false;
  const [only] = blocks;
  const element = only?.value[0] as { children?: Descendant[] } | undefined;
  if (blocks.length === 1 && only?.type === 'Paragraph' && only.meta.depth === 0 && element?.children) insertInline(editor, element.children);
  else insertBlocks(editor, nodesOf(blocks));
  return true;
}

/** A Slate fragment on the clipboard (a part of one line), as inline content or whole blocks. */
function insertFragment(editor: Editor, encoded: string): boolean {
  let fragment: unknown;
  try {
    fragment = JSON.parse(decodeURIComponent(window.atob(encoded)));
  } catch {
    return false;
  }
  if (!Array.isArray(fragment) || fragment.length === 0) return false;
  if (fragment.every(isBlockElement)) {
    insertBlocks(editor, nodesOf(blockMapEntries(fragment)));
    return true;
  }
  if (!fragment.every((node) => isContentElement(node) || Element.isElement(node))) return false;
  const children = fragment.flatMap((node: { children?: Descendant[] }, index) => (index > 0 ? [{ text: '\n' }, ...(node.children ?? [])] : (node.children ?? [])));
  insertInline(editor, children);
  return true;
}

/** Whole blocks of a fragment as stored blocks, with fresh ids for the blocks and their elements. */
function blockMapEntries(nodes: readonly BlockElement[]): StoredBlockData[] {
  return nodes.map((node, order) => ({
    id: newId(),
    type: node.blockType,
    meta: { order, depth: node.depth, ...node.meta },
    value: (node.value ?? node.children).map(freshIds),
  }));
}

/** Pictures (or other files) a registered block type takes: true when one took them. */
function insertFiles(editor: Editor, files: readonly File[]): boolean {
  if (files.length === 0) return false;
  const path: Path = currentBlock(editor)?.[1] ?? [Math.max(0, editor.children.length - 1)];
  for (const def of BLOCK_TYPES) {
    const taken = def.files ? files.filter((file) => def.files?.accepts(file)) : [];
    if (def.files && taken.length > 0) {
      void def.files.insert({ editor, path, files: taken });
      return true;
    }
  }
  return false;
}

/** Handles the clipboard's (or a drop's) data; false leaves it to Slate's own handling. */
export function pasteData(editor: Editor, data: DataTransfer): boolean {
  if (insertFiles(editor, Array.from(data.files))) return true;
  const html = data.getData('text/html');
  const text = data.getData('text/plain');
  let done = false;
  // One undo step: every operation of the paste in one new batch of the history.
  const run = (fn: () => boolean) => {
    if (HistoryEditor.isHistoryEditor(editor)) HistoryEditor.withNewBatch(editor, () => void (done = fn()));
    else done = fn();
    return done;
  };
  const block = currentBlock(editor)?.[0];
  if (block?.blockType === 'Code' && !isVoidBlock(block)) {
    const plain = text || new DOMParser().parseFromString(html, 'text/html').body.textContent || '';
    return plain !== '' && run(() => (Transforms.insertText(editor, plain.replace(/\r\n?/g, '\n')), true));
  }
  const url = linkUrlOf(text);
  if (url && editor.selection && Range.isExpanded(editor.selection) && Range.start(editor.selection).path[0] === Range.end(editor.selection).path[0]) {
    return run(() => wrapLink(editor, url));
  }
  const fragment = data.getData(SLATE_FRAGMENT);
  if (fragment && run(() => insertFragment(editor, fragment))) return true;
  const own = readBlocks(html);
  if (own && run(() => insertPasted(editor, own))) return true;
  if (html.trim() !== '' && run(() => insertPasted(editor, htmlToBlocks(html)))) return true;
  if (text.trim() === '') return false;
  return run(() => insertPasted(editor, looksLikeMarkdown(text) ? markdownToBlocks(text) : plainTextToBlocks(text)));
}

