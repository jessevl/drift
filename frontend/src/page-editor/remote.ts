/**
 * @file remote.ts
 * @description A document from another device, applied to the open page as Slate operations on the blocks it changed, never by
 * replacing the document: blocks the other side removed go, new ones are inserted where they stand, moved ones are moved, and a
 * changed block gets only its changes (its wrapper's keys, its element's props, the text of the leaves that differ, as text
 * operations; a table's rows and cells are matched by their ids, so a row added or edited elsewhere is only that row). Slate moves
 * the local selection through those operations, so the caret stays where it was in the text around it;
 * where a block's content has to be replaced whole (its shape changed), the caret is put back at the same character offset in it.
 * Nothing of it enters the undo history.
 * Used by: PageEditor (the remote handler), remote.test.
 */
import { Editor, Element, Node, Path, Point, Range, Text, Transforms, type Descendant } from 'slate';
import { HistoryEditor } from 'slate-history';
import { isBlockElement, type BlockElement } from './types';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** JSON equality of two plain values (stored documents hold only JSON). */
function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Two nodes have the same shape: the same tree of elements and leaves, whatever their keys and texts (those are patched in place). */
function sameShape(a: unknown, b: unknown): boolean {
  if (!isRecord(a) || !isRecord(b)) return false;
  const left = a.children;
  const right = b.children;
  if (!Array.isArray(left) || !Array.isArray(right)) return typeof a.text === 'string' && typeof b.text === 'string' && !('children' in a) && !('children' in b);
  return left.length === right.length && left.every((child, i) => sameShape(child, right[i]));
}

/** The wrapper keys of a block other than its children. */
function wrapperKeys(block: BlockElement): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...block };
  delete rest.children;
  return rest;
}

/** A point as a block id and a character offset in that block's text. */
interface Mark {
  blockId: string;
  offset: number;
}

function markOf(editor: Editor, point: Point): Mark | null {
  const index = point.path[0];
  const block = index === undefined ? undefined : editor.children[index];
  if (!isBlockElement(block) || index === undefined) return null;
  return { blockId: block.blockId, offset: Editor.string(editor, { anchor: Editor.start(editor, [index]), focus: point }).length };
}

/** The point `offset` characters into the block at `index` (its end when the text is shorter). */
function pointIn(editor: Editor, index: number, offset: number): Point {
  let left = offset;
  const block = editor.children[index];
  if (block) {
    for (const [leaf, path] of Node.texts(block)) {
      if (left <= leaf.text.length) return { path: [index, ...path], offset: left };
      left -= leaf.text.length;
    }
  }
  return Editor.end(editor, [index]);
}

/** Text operations that turn the leaf at `path` from `before` into `after` (the differing middle only). */
function patchText(editor: Editor, path: Path, before: string, after: string): void {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  const removed = before.length - start - end;
  if (removed > 0) Transforms.delete(editor, { at: { anchor: { path, offset: start }, focus: { path, offset: start + removed } } });
  const inserted = after.slice(start, after.length - end);
  if (inserted) Transforms.insertText(editor, inserted, { at: { path, offset: start } });
}

/** Sets an element's own keys (all but children) to those of `target`, removing the ones it no longer has. */
function patchKeys(editor: Editor, path: Path, current: Record<string, unknown>, target: Record<string, unknown>): void {
  const changed: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(current), ...Object.keys(target)])) {
    if (key === 'children' || key === 'text') continue;
    if (!same(current[key], target[key])) changed[key] = target[key];
  }
  // Slate interop: set_node takes the changed keys of any node (an element or a leaf); an undefined value removes the key.
  if (Object.keys(changed).length > 0) Transforms.setNodes<Element>(editor, changed as Partial<Element>, { at: path });
}

/** The `id`s of a list of children, when every one is an element with its own unique id (table rows and cells); else null. */
function childIds(children: readonly Descendant[]): string[] | null {
  const ids: string[] = [];
  for (const child of children) {
    const id = Element.isElement(child) ? (child as { id?: unknown }).id : undefined;
    if (typeof id !== 'string') return null;
    ids.push(id);
  }
  return new Set(ids).size === ids.length ? ids : null;
}

/** Brings one node to `target`: its keys, its text, its children. Returns true when some content under it was replaced whole. */
function patchNode(editor: Editor, path: Path, current: Descendant, target: Descendant): boolean {
  // Slate interop: nodes are read as plain records of their keys to compare them.
  if (Text.isText(current) && Text.isText(target)) {
    if (current.text !== target.text) patchText(editor, path, current.text, target.text);
    patchKeys(editor, path, current as unknown as Record<string, unknown>, target as unknown as Record<string, unknown>);
    return false;
  }
  if (Element.isElement(current) && Element.isElement(target)) {
    patchKeys(editor, path, current as unknown as Record<string, unknown>, target as unknown as Record<string, unknown>);
    return patchChildren(editor, path, current.children, target.children);
  }
  return false;
}

/**
 * Brings the children of the element at `path` to `target`. Children that all carry their own ids (a table's rows, a row's cells)
 * are matched by id, so a row added, removed or moved elsewhere is just that; children of the same shape are patched in place; any
 * other change replaces the children whole. Returns true when something was replaced whole (the caret in it needs putting back).
 */
function patchChildren(editor: Editor, path: Path, current: readonly Descendant[], target: readonly Descendant[]): boolean {
  if (same(current, target)) return false;
  const ids = childIds(current);
  const targetIds = childIds(target);
  if (ids && targetIds) {
    let replaced = false;
    const wanted = new Set(targetIds);
    for (let i = ids.length - 1; i >= 0; i--) if (!wanted.has(ids[i] ?? '')) Transforms.removeNodes(editor, { at: path.concat(i) });
    target.forEach((child, index) => {
      const now = (Node.get(editor, path) as Element).children;
      const at = now.findIndex((node, i) => i >= index && Element.isElement(node) && (node as { id?: unknown }).id === targetIds[index]);
      if (at < 0) {
        Transforms.insertNodes(editor, structuredClone(child), { at: path.concat(index) });
        return;
      }
      if (at !== index) Transforms.moveNodes(editor, { at: path.concat(at), to: path.concat(index) });
      const moved = (Node.get(editor, path) as Element).children[index];
      if (moved && patchNode(editor, path.concat(index), moved, child)) replaced = true;
    });
    return replaced;
  }
  if (current.length === target.length && current.every((child, i) => sameShape(child, target[i]))) {
    let replaced = false;
    current.forEach((child, i) => {
      const other = target[i];
      if (other && patchNode(editor, path.concat(i), child, other)) replaced = true;
    });
    return replaced;
  }
  for (let i = current.length - 1; i >= 0; i--) Transforms.removeNodes(editor, { at: path.concat(i) });
  Transforms.insertNodes(editor, structuredClone([...target]), { at: path.concat(0) });
  return true;
}

/**
 * Brings the block at `index` to `target`. Returns true when its content was replaced whole (the caret in it needs putting back).
 */
function patchBlock(editor: Editor, index: number, current: BlockElement, target: BlockElement): boolean {
  const at = [index];
  if ((current.value === undefined) !== (target.value === undefined)) {
    // A block that turned from text to void or back: replaced whole.
    Transforms.removeNodes(editor, { at });
    Transforms.insertNodes(editor, structuredClone(target), { at });
    return true;
  }
  patchKeys(editor, at, wrapperKeys(current), wrapperKeys(target));
  if (current.value !== undefined) return false;
  return patchChildren(editor, at, current.children, target.children);
}

/** Applies `incoming` (the other device's document as the adapter reads it) to the editor. */
export function applyRemote(editor: Editor, incoming: readonly BlockElement[]): void {
  const selection = editor.selection;
  const marks = selection ? { anchor: markOf(editor, selection.anchor), focus: markOf(editor, selection.focus) } : null;
  const replaced = new Set<string>();
  const wanted = new Set(incoming.map((block) => block.blockId));

  const apply = () =>
    Editor.withoutNormalizing(editor, () => {
      // 1. Blocks the other device removed, from the end so the indexes hold.
      for (let i = editor.children.length - 1; i >= 0; i--) {
        const node = editor.children[i];
        if (!isBlockElement(node) || !wanted.has(node.blockId)) Transforms.removeNodes(editor, { at: [i] });
      }
      // 2. In the incoming order: insert what is new, move what moved, patch what changed.
      incoming.forEach((target, index) => {
        let at = -1;
        for (let i = index; i < editor.children.length; i++) {
          const node = editor.children[i];
          if (isBlockElement(node) && node.blockId === target.blockId) {
            at = i;
            break;
          }
        }
        if (at < 0) {
          Transforms.insertNodes(editor, structuredClone(target), { at: [index] });
          return;
        }
        if (at !== index) Transforms.moveNodes(editor, { at: [at], to: [index] });
        const current = editor.children[index];
        if (isBlockElement(current) && patchBlock(editor, index, current, target)) replaced.add(target.blockId);
      });
    });

  if (HistoryEditor.isHistoryEditor(editor)) HistoryEditor.withoutSaving(editor, apply);
  else apply();

  // The caret in a block replaced whole goes back to its character offset there.
  if (!marks || replaced.size === 0) return;
  const restore = (mark: Mark | null, fallback: Point | undefined): Point | undefined => {
    if (!mark || !replaced.has(mark.blockId)) return fallback;
    const index = editor.children.findIndex((node) => isBlockElement(node) && node.blockId === mark.blockId);
    return index < 0 ? fallback : pointIn(editor, index, mark.offset);
  };
  const now = editor.selection;
  const anchor = restore(marks.anchor, now?.anchor);
  const focus = restore(marks.focus, now?.focus);
  if (anchor && focus && !(now && Range.equals(now, { anchor, focus }))) Transforms.select(editor, { anchor, focus });
}
