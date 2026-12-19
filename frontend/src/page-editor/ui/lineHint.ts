/**
 * @file lineHint.ts
 * @description Which line of the page shows the empty line's hint (LinePlaceholder): the caret's empty text line while the page
 * has the focus, else the only line of an empty page.
 * Used by: LinePlaceholder.
 */
import { Node, Range, type Editor, type Path } from 'slate';
import { textDef } from '../blocks';
import { isBlockElement, isVoidBlock } from '../types';

/** An empty line that can be typed in (not a picture, not a table: their cells are not lines of the page). */
function isEmptyLine(node: unknown): boolean {
  return isBlockElement(node) && !isVoidBlock(node) && textDef(node.blockType) !== undefined && Node.string(node) === '';
}

/** The line that shows the hint: the caret's empty line while the page has the focus, else the only line of an empty page. */
export function hintLine(editor: Editor, focused: boolean): Path | null {
  const { selection, children } = editor;
  if (focused && selection && Range.isCollapsed(selection)) {
    const index = selection.anchor.path[0];
    if (index !== undefined && isEmptyLine(children[index])) return [index];
  }
  const [only] = children;
  return children.length === 1 && isBlockElement(only) && only.blockType === 'Paragraph' && isEmptyLine(only) ? [0] : null;
}
