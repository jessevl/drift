/**
 * @file FormatBar.tsx
 * @description The desktop format bar over selected text: Bold, Italic, Underline,
 * Strikethrough and Code, then Link (the link card's field) and Highlight (the colour menu: six highlighter favourites, More, Text
 * color, Remove; one `highlight` mark holds both halves), then the AI button when Compass offers rewrites. It shows while text is
 * selected and the pointer is not still selecting, on the one floating material; its buttons act on mouse down so the text keeps
 * its selection.
 * Used by: useTextChrome.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Editor, Range } from 'slate';
import { ReactEditor, useFocused, useSlate } from 'slate-react';
import { AiMenuButton } from '@/editor/ai/AiMenuButton';
import type { AiPageHost } from '@/editor/ai/aiHost';
import { HighlightMenu } from '@/editor/plugins/editor-ui/HighlightMenu';
import { ToolbarFormatButton } from '@/editor/toolbar/ToolbarFormatButton';
import { Bold, Code, Highlighter, Italic, Link2, Strikethrough, Underline } from '@/items/icons/lucide';
import { useAiFeature } from '@/stores/compassStore';
import { isMarkActive, toggleMark } from '../commands';
import { blockSelectionOf } from '../ui/blockSelection';
import type { MarkKind, TextLeaf } from '../types';
import { activeLink } from './links';

const ICON = 16;
const MARKS: ReadonlyArray<[MarkKind, string, typeof Bold]> = [
  ['bold', 'Bold', Bold],
  ['italic', 'Italic', Italic],
  ['underline', 'Underline', Underline],
  ['strike', 'Strikethrough', Strikethrough],
  ['code', 'Code', Code],
];

type Highlight = NonNullable<TextLeaf['highlight']>;

interface Props {
  aiHost: AiPageHost;
  /** Opens the link card's field for the selection. */
  onLink: () => void;
  /** The link field is open: the bar steps aside. */
  hidden: boolean;
}

/** Whether the pointer is pressed in the page (a selection still being dragged out). */
function usePointerSelecting(): boolean {
  const [down, setDown] = useState(false);
  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-slate-editor]')) setDown(true);
    };
    const onUp = () => setDown(false);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onUp, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('pointercancel', onUp, true);
    };
  }, []);
  return down;
}

export function FormatBar({ aiHost, onLink, hidden }: Props) {
  const editor = useSlate() as Editor & ReactEditor;
  const focused = useFocused();
  const selecting = usePointerSelecting();
  // Selected blocks are acted on as blocks (the block menu, the AI menu), so the text bar stays away from them.
  const blocks = blockSelectionOf(editor);
  const blocksOn = useSyncExternalStore(blocks.subscribe, blocks.isOn);
  const aiRewrite = useAiFeature('rewrite');
  // The colour menu belongs to the selection it was opened for: another selection, or none, closes it.
  const [menuFor, setMenuFor] = useState<Range | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const { selection } = editor;
  const shown = !hidden && !blocksOn && focused && !selecting && selection !== null && Range.isExpanded(selection) && Editor.string(editor, selection) !== '';
  const menu = shown && menuFor !== null && selection !== null && Range.equals(menuFor, selection);

  // Above the selection, centred on it, kept on the screen; below it when there is no room above. Placed on the element itself
  // after it is drawn (its own width is needed), so a move of the selection costs no second render.
  useLayoutEffect(() => {
    const element = bar.current;
    if (!shown || !selection || !element) return;
    try {
      const rect = ReactEditor.toDOMRange(editor, selection).getBoundingClientRect();
      const top = rect.top - element.offsetHeight - 8 >= 8 ? rect.top - element.offsetHeight - 8 : rect.bottom + 8;
      element.style.top = `${top}px`;
      element.style.left = `${Math.max(8, Math.min(rect.left + rect.width / 2 - element.offsetWidth / 2, window.innerWidth - element.offsetWidth - 8))}px`;
      element.style.visibility = 'visible';
    } catch {
      element.style.visibility = 'hidden';
    }
  });

  // A press outside the colour menu closes it.
  useEffect(() => {
    if (!menu) return undefined;
    const onDown = (event: MouseEvent) => {
      if (!(event.target instanceof Element && event.target.closest('[data-highlight-menu]'))) setMenuFor(null);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menu]);

  if (!shown) return null;
  const current = ((Editor.marks(editor) as TextLeaf | null)?.highlight ?? null) as Highlight | null;
  // Highlight and text colour are two halves of one mark: setting one keeps the other.
  const colour = (values: Highlight) => {
    Editor.addMark(editor, 'highlight', { ...current, ...values });
    setMenuFor(null);
  };
  const removeColour = () => {
    Editor.removeMark(editor, 'highlight');
    setMenuFor(null);
  };

  return createPortal(
    <div
      ref={bar}
      role="toolbar"
      aria-label="Format text"
      data-testid="format-bar"
      style={{ top: -9999, left: -9999, visibility: 'hidden' }}
      className="float-surface fixed z-[9999] rounded-full px-2 py-1"
    >
      <div className="relative flex items-center gap-0.5" data-highlight-menu>
        {MARKS.map(([mark, label, Icon]) => (
          <ToolbarFormatButton key={mark} label={label} isActive={isMarkActive(editor, mark)} onClick={() => toggleMark(editor, mark)}>
            <Icon size={ICON} />
          </ToolbarFormatButton>
        ))}
        <div className="mx-0.5 h-5 w-px bg-[var(--color-border-default)] opacity-50" />
        <ToolbarFormatButton label="Link" isActive={activeLink(editor) !== null} onClick={onLink}>
          <Link2 size={ICON} />
        </ToolbarFormatButton>
        <ToolbarFormatButton label="Highlight" isActive={current !== null || menu} onClick={() => setMenuFor(menu ? null : editor.selection)}>
          <Highlighter size={ICON} />
        </ToolbarFormatButton>
        {aiRewrite ? (
          <>
            <div className="mx-0.5 h-5 w-px bg-[var(--color-border-default)] opacity-50" />
            <AiMenuButton host={aiHost} />
          </>
        ) : null}
        {menu ? <HighlightMenu onHighlight={colour} onTextColor={colour} onRemove={removeColour} /> : null}
      </div>
    </div>,
    document.body,
  );
}
