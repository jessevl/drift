/**
 * @file createBlockEditor.ts
 * @description A page editor: Slate with React, history, the page's block behaviour (withBlocks), its text behaviour (the
 * clipboard, inline Markdown marks, the pickers' triggers: text/withText) and the hooks of its insert and move chrome
 * (withInsertUi: the slash menu and the block selection follow every change), and on top the block types' own overrides
 * (withBlockTypes: a table's keys and clipboard inside it).
 * Used by: BlockEditor, PageSurface.
 */
import { createEditor, type Editor } from 'slate';
import { withHistory } from 'slate-history';
import { withReact, type ReactEditor } from 'slate-react';
import { withBlockTypes } from './blocks';
import { withText } from './text/withText';
import { withInsertUi } from './ui/withInsertUi';
import { withBlocks } from './withBlocks';

export function createBlockEditor(): Editor & ReactEditor {
  return withBlockTypes(withInsertUi(withText(withBlocks(withHistory(withReact(createEditor()))))));
}
