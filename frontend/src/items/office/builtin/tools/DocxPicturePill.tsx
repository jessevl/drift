/**
 * @file DocxPicturePill.tsx
 * @description The pill of a selected picture in a Word document: text wrapping (each way described), rotate left and right, flip horizontally and vertically, position and picture properties (the editor's dialog, which also holds the alt text), and delete (the Delete key, sent to the editor).
 * Used by: DocxPane.
 */
import type { DocxEditorRef } from '@betteroffice/docx-react';
import type { LineName } from '@frameer/icons/LineIcon';
import type { MenuEntry } from './menuKit';
import { ObjectPill, PillRule } from './ObjectPill';
import { pressDelete } from './docxKeys';
import { ToolButton, ToolMenu } from './parts';
import { useCommandState } from './useCommandState';
import type { DocxStore } from '../boContract';

/** What each way of wrapping does, in the menu's words. */
const WRAPS: Record<string, { label: string; desc: string; icon: LineName }> = {
  inline: { label: 'In line with text', desc: 'Moves with the text, like a letter', icon: 'wrapinline' },
  squareLeft: { label: 'Square, left', desc: 'Floats left, text wraps on the right', icon: 'wrapleft' },
  squareRight: { label: 'Square, right', desc: 'Floats right, text wraps on the left', icon: 'wrapright' },
  square: { label: 'Square', desc: 'Text wraps around the picture', icon: 'wrapleft' },
  tight: { label: 'Tight', desc: 'Text wraps close around the picture', icon: 'wrapleft' },
  through: { label: 'Through', desc: 'Text flows through its open parts', icon: 'wrapleft' },
  topAndBottom: { label: 'Top and bottom', desc: 'Text above and below only', icon: 'wraptopbottom' },
  behind: { label: 'Behind text', desc: 'Sits under the text', icon: 'wrapbehind' },
  inFront: { label: 'In front of text', desc: 'Sits over the text', icon: 'wrapfront' },
};


export function DocxPicturePill({ store, api, refocus }: { store: DocxStore | null; api: DocxEditorRef | null; refocus: () => void }) {
  const wrap = useCommandState(store, (s) => s.getState('imageWrap'), null);
  const transform = useCommandState(store, (s) => s.getState('imageTransform', { action: 'rotateCW' }).enabled, false);
  if (!wrap?.enabled) return null;
  const current = wrap.value ?? 'inline';
  const wraps = (): MenuEntry[] =>
    (wrap.options ?? []).map((option) => {
      const look = WRAPS[option.args.wrap] ?? { label: option.label, desc: '', icon: 'wrapleft' as LineName };
      return { id: `wrap-${option.args.wrap}`, label: look.label, desc: look.desc || undefined, line: look.icon, checked: option.args.wrap === current, onClick: () => void store?.execute('imageWrap', option.args) };
    });
  const turn = (action: 'rotateCW' | 'rotateCCW' | 'flipH' | 'flipV') => () => void store?.execute('imageTransform', { action });
  const properties = () => void store?.execute('imageProperties', null);
  return (
    <ObjectPill label="Picture" refocus={refocus} testId="docx-picture-pill">
      <ToolMenu pill label="Text wrapping" icon={WRAPS[current]?.icon ?? 'wrapinline'} pressed panelClass="w-[312px]" entries={wraps} />
      <PillRule />
      <ToolButton pill icon="rotateleft" label="Rotate left" disabled={!transform} onRun={turn('rotateCCW')} />
      <ToolButton pill icon="rotate" label="Rotate right" disabled={!transform} onRun={turn('rotateCW')} />
      <ToolButton pill icon="fliph" label="Flip horizontally" disabled={!transform} onRun={turn('flipH')} />
      <ToolButton pill icon="flipv" label="Flip vertically" disabled={!transform} onRun={turn('flipV')} />
      <PillRule />
      <ToolButton pill icon="position" label="Position…" onRun={properties} />
      <ToolButton pill icon="alttext" label="Picture properties" onRun={properties} />
      <PillRule />
      <ToolButton pill icon="trash" label="Delete" onRun={() => pressDelete(api)} />
    </ObjectPill>
  );
}
