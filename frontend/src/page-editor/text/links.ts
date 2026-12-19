/**
 * @file links.ts
 * @description Inline links in the page's one editor, stored as Yoopta's `link` element (`{ id,
 * type: 'link', props: { url, target: '_self', rel, title, nodeType: 'inline' }, children }`): the link the caret is in, making the
 * selected text a link (Cmd/Ctrl+K, the format bar, a web address pasted over it), changing and removing one, and the link to an
 * item or task that `@` and `[[` put in (`/i/<id>`, the item's name as its text, the caret after it, as `setup/inlineLink`).
 * Also where the link field (LinkEditor) opens for a range.
 * Used by: clipboard/paste, LinkEditor, FormatBar, useTextChrome, useMentions.
 */
import { Editor, Element, Node, Path, Range, Transforms, type Point } from 'slate';
import { ReactEditor } from 'slate-react';
import { itemHref } from '@/items/hrefs';
import { itemIdOfInlineUrl } from '@/editor/setup/inlineLink';
import { newId } from '../ids';
import type { ContentElement } from '../types';

const isLink = (node: unknown): node is ContentElement => Element.isElement(node) && (node as { type?: unknown }).type === 'link';

/** A fresh link element holding `text`. */
export function linkElement(url: string, text: string, title = text): ContentElement {
  return { id: newId(), type: 'link', props: { url, target: '_self', rel: 'noopener noreferrer', title, nodeType: 'inline' }, children: [{ text }] };
}

/**
 * The address a pasted or typed text links to, when it is one address and nothing else: a web or mail address, or a link to an
 * item of this workspace (`/i/<id>`, also as this app's full address, stored as `/i/<id>` like an `@` link). Null otherwise.
 */
export function linkUrlOf(text: string, origin = typeof window === 'undefined' ? '' : window.location.origin): string | null {
  const value = text.trim();
  if (value === '' || /\s/.test(value)) return null;
  if (itemIdOfInlineUrl(value)) return value;
  if (origin && value.startsWith(`${origin}/i/`) && itemIdOfInlineUrl(value.slice(origin.length))) return value.slice(origin.length);
  if (/^(?:https?:\/\/[^/\s]+\.[^\s]+|https?:\/\/localhost\S*|mailto:[^\s@]+@[^\s@]+)$/i.test(value)) return value;
  if (/^www\.[^\s.]+\.[^\s]+$/i.test(value)) return `https://${value}`;
  return null;
}

/** The link the selection is in (both ends inside it), if any. */
export function activeLink(editor: Editor): [ContentElement, Path] | null {
  const { selection } = editor;
  if (!selection) return null;
  const [entry] = Editor.nodes(editor, { at: selection, match: isLink });
  if (!entry) return null;
  const [node, path] = entry;
  return Path.isAncestor(path, selection.anchor.path) && Path.isAncestor(path, selection.focus.path) ? [node as ContentElement, path] : null;
}

/** The url of a link element. */
export function urlOf(link: ContentElement): string {
  return typeof link.props?.url === 'string' ? link.props.url : '';
}

/**
 * Makes the selection a link to `url`. Inside a link it changes that link's address; over text it unwraps any links there and
 * wraps the text; at a caret outside a link it puts the address in as a linked text. False when there is no selection.
 */
export function wrapLink(editor: Editor, url: string): boolean {
  const { selection } = editor;
  if (!selection) return false;
  const current = activeLink(editor);
  if (current) {
    setLinkUrl(editor, current[1], url);
    return true;
  }
  if (Range.isCollapsed(selection)) {
    Transforms.insertNodes(editor, linkElement(url, url) as Node, { select: true });
    Transforms.move(editor, { distance: 1, unit: 'offset' });
    return true;
  }
  const text = Editor.string(editor, selection);
  Editor.withoutNormalizing(editor, () => {
    Transforms.unwrapNodes(editor, { at: selection, match: isLink, split: true });
    const link = { ...linkElement(url, text), children: [] };
    // Slate interop: the element is the kernel's content shape.
    Transforms.wrapNodes(editor, link as Element, { at: editor.selection ?? selection, split: true });
  });
  Transforms.collapse(editor, { edge: 'end' });
  // The caret goes after the link, not at the end of its text: what is typed next is not part of the link, whether the browser
  // reports its caret after the link first or the keys come by code (keys held while the link field hands the focus back).
  if (activeLink(editor)) Transforms.move(editor, { distance: 1, unit: 'offset' });
  return true;
}

/** Changes the address of the link at `path`. */
export function setLinkUrl(editor: Editor, path: Path, url: string): void {
  const node = Node.get(editor, path) as ContentElement;
  Transforms.setNodes<ContentElement>(editor, { props: { ...node.props, url } }, { at: path });
}

/** Removes the link at `path`, keeping its text. */
export function unwrapLink(editor: Editor, path: Path): void {
  Transforms.unwrapNodes(editor, { at: path, match: (node, at) => isLink(node) && Path.equals(at, path) });
}

/** Puts a link to an item or task at `at` (its name as the text) and the caret right after it, so the next keys land there. */
export function insertItemLink(editor: Editor, id: string, text: string, at: Point): void {
  const point = Editor.hasPath(editor, at.path) ? at : (editor.selection?.anchor ?? Editor.end(editor, []));
  Transforms.select(editor, point);
  // An item link stores no title (the text is the item's name when it was linked).
  Transforms.insertNodes(editor, linkElement(itemHref(id), text, '') as Node, { select: true });
  Transforms.move(editor, { distance: 1, unit: 'offset' });
}

/** What the card edits: the text range to link, the link's address when there is one, and where the card goes. */
export interface LinkEdit {
  range: Range;
  url: string;
  /** The link's path when an existing link is edited. */
  link: number[] | null;
  top: number;
  left: number;
}

export const LINK_EDITOR_WIDTH = 320;

/** Where the card opens for a range of the page: under it, kept on the screen. */
export function linkEditAt(editor: Editor & ReactEditor, range: Range, url: string, link: number[] | null): LinkEdit | null {
  try {
    const rect = ReactEditor.toDOMRange(editor, range).getBoundingClientRect();
    return { range, url, link, top: rect.bottom + 8, left: Math.max(8, Math.min(rect.left, window.innerWidth - LINK_EDITOR_WIDTH - 8)) };
  } catch {
    return null;
  }
}
