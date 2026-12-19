/**
 * @file PhoneBar.tsx
 * @description The phone toolbar of the page (PhoneFormatBar: Aa with the marks, the common kinds and
 * the AI row and Select blocks (PhoneBlockSelection), To-do, Add a photo, Undo, Redo, the coral add button and Done) on this editor. The add button opens the slash menu
 * on the empty line at the caret or a new one under it (slashController), by typing the "/" as the keyboard would; the photo
 * button opens the picture chooser for several pictures at once, each stored and put in under the caret's line.
 * Every button acts without taking the focus from the page, so the keyboard stays up.
 * Used by: PageChrome (handhelds).
 */
import { useMemo } from 'react';
import { Editor } from 'slate';
import { HistoryEditor } from 'slate-history';
import { ReactEditor } from 'slate-react';
import type { AiPageHost } from '@/editor/ai/aiHost';
import { PhoneFormatBar, type FormatBarHost } from '@/editor/toolbar/PhoneFormatBar';
import { chooseImageFiles, insertImages } from '../blocks/image/imageUpload';
import { currentBlock, setBlockType, toggleMark } from '../commands';
import { isVoidBlock } from '../types';
import { pageOf } from './blockKeys';
import { startPhoneSelection } from './phoneSelection';
import { openSlashBelow } from './slashController';
import { watchEditor } from './withInsertUi';

const MARKS = ['bold', 'italic', 'underline', 'strike'] as const;

/** The photo button: several pictures from the chooser, opened inside the tap (Android Chrome opens a chooser only in the gesture). */
function photoOf(editor: Editor): FormatBarHost['photo'] {
  return {
    pick: () => {
      const at = currentBlock(editor)?.[1];
      chooseImageFiles(true, (files) => void insertImages(editor, files, at));
    },
  };
}

export function PhoneBar({ editor, ai }: { editor: Editor; ai: AiPageHost }) {
  const host = useMemo<FormatBarHost>(
    () => ({
      root: () => pageOf(editor),
      readOnly: () => ReactEditor.isReadOnly(editor as ReactEditor),
      watch: (update) => watchEditor(editor, update),
      marks: () => {
        const marks = (Editor.marks(editor) ?? {}) as Record<string, unknown>;
        return new Set(MARKS.filter((mark) => marks[mark] === true));
      },
      blockType: () => currentBlock(editor)?.[0].blockType ?? null,
      toggleMark: (mark) => toggleMark(editor, mark),
      setBlockType: (type) => {
        const entry = currentBlock(editor);
        if (entry && !isVoidBlock(entry[0])) setBlockType(editor, entry[1], type);
      },
      undo: () => HistoryEditor.isHistoryEditor(editor) && HistoryEditor.undo(editor),
      redo: () => HistoryEditor.isHistoryEditor(editor) && HistoryEditor.redo(editor),
      openBlockMenu: () => openSlashBelow(editor),
      blur: () => ReactEditor.blur(editor as ReactEditor),
      selectBlocks: () => {
        const block = currentBlock(editor)?.[0];
        if (block) startPhoneSelection(editor, block.blockId);
      },
      ai,
      photo: photoOf(editor),
    }),
    [editor, ai],
  );
  return <PhoneFormatBar host={host} />;
}
