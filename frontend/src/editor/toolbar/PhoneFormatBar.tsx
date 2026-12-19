/**
 * @file PhoneFormatBar.tsx
 * @description The page's toolbar on phones and tablets: one row of 44 px buttons parked on top of the
 * on-screen keyboard while the editor has focus. "Aa" opens the marks (bold, italic, underline, strike) and the common blocks
 * (heading, bulleted and numbered list, quote) in a small panel, with the AI button (the AI menu of rewrites, for the chosen text
 * or the block at the caret) when Compass offers it; the bar itself holds Aa, To-do, Add a photo, Undo and Redo, so all of it fits
 * 360 px, on the shared blurred bar material (`float-bar`); then a coral add button, which opens the block menu ("/") on an empty
 * line, and Done, which puts the keyboard away. The editor is reached through a `FormatBarHost`.
 *
 * Focus is read from the DOM (an editor's own focus events are not reliable), and losing it only
 * counts once it has lasted a moment. Whether the editor has focus and the marks active at the caret are mirrored into
 * `editorChromeStore` (the phone tab bar steps aside while the editor has focus).
 * Used by: page-editor's phone bar.
 */
import { useEffect, useRef, useState } from 'react';
import { Bold, GripVertical, Image as ImageIcon, Italic, List, ListChecks, ListOrdered, Plus, Redo2, Strikethrough, Underline, Undo2 } from '@/items/icons/lucide';
import { useKeyboardInset } from '@/app/useKeyboardInset';
import { ToolbarFormatButton } from '@/editor/toolbar/ToolbarFormatButton';
import { useEditorChromeStore } from '@/editor/editorChromeStore';
import { AiMenuButton } from '@/editor/ai/AiMenuButton';
import type { AiPageHost } from '@/editor/ai/aiHost';
import { useAiFeature } from '@/stores/compassStore';

export type FormatMark = 'bold' | 'italic' | 'underline' | 'strike';

/** What the bar needs of the editor. Made once per editor (the bar subscribes through `watch`). */
export interface FormatBarHost {
  /** The editor's root element: focus inside it shows the bar. */
  root: () => HTMLElement | null;
  readOnly: () => boolean;
  /** Calls `update` whenever the marks or the block at the caret may have changed; returns the stop. */
  watch: (update: () => void) => () => void;
  marks: () => ReadonlySet<string>;
  /** The type of the block at the caret. */
  blockType: () => string | null;
  toggleMark: (mark: FormatMark) => void;
  /** Turns the block at the caret into `type`, keeping the caret in it. */
  setBlockType: (type: string) => void;
  undo: () => void;
  redo: () => void;
  /** Opens the block menu, as typing "/" on an empty line would. */
  openBlockMenu: () => void;
  /** Ends editing (the editor's own blur; the bar then also takes the DOM focus away). */
  blur: () => void;
  ai: AiPageHost;
  /** "Select blocks" in the Aa panel: whole blocks from the caret's block, for the selection bar's Copy and AI. Absent: no row. */
  selectBlocks?: () => void;
  /** The photo button: files from the system picker go to `insert`; or `pick` opens the editor's own chooser; or why it is off. */
  photo: { insert: (files: File[]) => void } | { pick: () => void } | { unavailable: string };
}

const FORMATS = [
  { id: 'bold', label: 'Bold', Icon: Bold },
  { id: 'italic', label: 'Italic', Icon: Italic },
  { id: 'underline', label: 'Underline', Icon: Underline },
  { id: 'strike', label: 'Strikethrough', Icon: Strikethrough },
] as const;

const ICON = { className: 'h-5 w-5', strokeWidth: 2, 'aria-hidden': true } as const;

/** The two kinds the icon set has no drawing for are set in type, as the slash menu does. */
const HeadingMark = () => (
  <span aria-hidden="true" className="font-mono text-sm font-bold">
    H2
  </span>
);
const QuoteMark = () => (
  <span aria-hidden="true" className="font-serif text-xl font-bold leading-none">
    {'\u201C'}
  </span>
);

/** The common blocks. Each turns the block at the caret into that kind, or back into a paragraph when it already is one. */
const BLOCKS = [
  { type: 'HeadingTwo', label: 'Heading', Icon: HeadingMark },
  { type: 'TodoList', label: 'To-do list', Icon: () => <ListChecks {...ICON} /> },
  { type: 'BulletedList', label: 'Bulleted list', Icon: () => <List {...ICON} /> },
  { type: 'NumberedList', label: 'Numbered list', Icon: () => <ListOrdered {...ICON} /> },
  { type: 'Blockquote', label: 'Quote', Icon: QuoteMark },
] as const;

const TARGET = 'h-11 w-11 flex-none';

/** Whether the focused element is inside this editor (the page title, the slash menu's search and the bar itself are not). */
function hasFocusIn(host: FormatBarHost): boolean {
  const active = document.activeElement;
  return !!active && !!host.root()?.contains(active);
}

const Divider = () => <span className="mx-1 h-6 w-px flex-none bg-[var(--line-2)]" aria-hidden="true" />;

export function PhoneFormatBar({ host }: { host: FormatBarHost }) {
  const [focused, setFocused] = useState(false);
  const [blockType, setBlockType] = useState<string | null>(null);
  const [styles, setStyles] = useState(false);
  // The photo button opens the system picker, which on a phone offers the camera as well as the library.
  const photoInput = useRef<HTMLInputElement>(null);
  const activeMarks = useEditorChromeStore((s) => s.activeMarks);
  const setEditorFocused = useEditorChromeStore((s) => s.setEditorFocused);
  const setActiveMarks = useEditorChromeStore((s) => s.setActiveMarks);
  const { bottomInset } = useKeyboardInset();
  const aiRewrite = useAiFeature('rewrite');

  // Focus moves between blocks on Enter (in an editor of one editable per block), so losing it only counts once it has lasted a moment.
  useEffect(() => {
    let blurTimer: ReturnType<typeof setTimeout> | undefined;
    const show = (value: boolean) => {
      setFocused(value);
      if (!value) setStyles(false);
      setEditorFocused(value);
    };
    const sync = () => {
      clearTimeout(blurTimer);
      if (hasFocusIn(host)) show(true);
      else blurTimer = setTimeout(() => show(hasFocusIn(host)), 150);
    };
    document.addEventListener('focusin', sync);
    document.addEventListener('focusout', sync);
    if (hasFocusIn(host)) show(true);
    return () => {
      clearTimeout(blurTimer);
      document.removeEventListener('focusin', sync);
      document.removeEventListener('focusout', sync);
      setEditorFocused(false);
    };
  }, [host, setEditorFocused]);

  // Which marks are active at the caret, and the kind of the block the caret is in.
  useEffect(() => {
    const update = () => {
      setActiveMarks(host.marks());
      setBlockType(host.blockType());
    };
    const stop = host.watch(update);
    update();
    return () => {
      stop();
      setActiveMarks(new Set());
    };
  }, [host, setActiveMarks]);

  if (!focused || host.readOnly()) return null;

  // Turning the block into the kind it already is gives the paragraph back, the way the toolbar of a notes app behaves.
  const turnInto = (type: string) => host.setBlockType(blockType === type ? 'Paragraph' : type);
  const pickPhoto = () => {
    if ('pick' in host.photo) host.photo.pick();
    else if ('insert' in host.photo) photoInput.current?.click();
  };

  return (
    <div
      role="toolbar"
      aria-label="Text formatting"
      // The bar renders inside the editor's root: a
      // press on Done or between the buttons must not reach it.
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      // The caret keeps clear of it (editor/setup/useCaretInView).
      data-floating-foot=""
      className="float-bar fixed inset-x-0 z-[60] flex items-center gap-0.5 pl-2"
      style={{ borderTop: '1px solid var(--line)', borderBottom: 'none', bottom: bottomInset, paddingBottom: bottomInset > 0 ? 0 : 'env(safe-area-inset-bottom)' }}
    >
      {styles ? (
        // The marks and the other block kinds sit one tap away, so the bar itself keeps to what fits a 360 px phone.
        <div role="group" aria-label="Text styles" className="float-surface absolute bottom-full left-2 mb-2 flex flex-col gap-0.5 rounded-[var(--radius-card)] p-1">
          <div className="flex gap-0.5">
            {FORMATS.map(({ id, label, Icon }) => (
              <ToolbarFormatButton key={id} label={label} className={TARGET} isActive={activeMarks.has(id)} onClick={() => host.toggleMark(id)}>
                <Icon {...ICON} />
              </ToolbarFormatButton>
            ))}
          </div>
          <div className="flex gap-0.5">
            {BLOCKS.filter(({ type }) => type !== 'TodoList').map(({ type, label, Icon }) => (
              <ToolbarFormatButton
                key={type}
                label={label}
                className={TARGET}
                isActive={blockType === type}
                onClick={() => {
                  turnInto(type);
                  setStyles(false);
                }}
              >
                <Icon />
              </ToolbarFormatButton>
            ))}
          </div>
          {aiRewrite ? (
            // The rewrites take the chosen text, or the whole block at the caret when nothing is chosen.
            <div className="flex items-center gap-2 border-t border-[var(--line)] pt-1">
              <AiMenuButton host={host.ai} phone onOpen={() => setStyles(false)} />
              <span className="text-[13px] text-[var(--ink-2)]">Rewrite, translate, turn into</span>
            </div>
          ) : null}
          {host.selectBlocks ? (
            // Whole blocks, from the caret's block: the selection bar then copies them or hands them to AI.
            <div className="border-t border-[var(--line)] pt-1">
              <button
                type="button"
                onClick={() => {
                  setStyles(false);
                  host.selectBlocks?.();
                }}
                className="flex h-11 w-full items-center gap-2 rounded-[var(--radius-tab)] px-3 text-left text-[13px] text-[var(--ink)] outline-none active:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              >
                <GripVertical {...ICON} className="h-5 w-5 text-[var(--ink-2)]" />
                Select blocks
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 items-center gap-0.5">
        <ToolbarFormatButton label="Text styles" className={`${TARGET} text-[15px] font-semibold`} isActive={styles || activeMarks.size > 0} onClick={() => setStyles((open) => !open)}>
          <span aria-hidden="true">Aa</span>
        </ToolbarFormatButton>
        <ToolbarFormatButton label="To-do list" className={TARGET} isActive={blockType === 'TodoList'} onClick={() => turnInto('TodoList')}>
          <ListChecks {...ICON} />
        </ToolbarFormatButton>
        <ToolbarFormatButton label="Add a photo" className={TARGET} disabled={'unavailable' in host.photo} title={'unavailable' in host.photo ? host.photo.unavailable : undefined} onClick={pickPhoto}>
          <ImageIcon {...ICON} />
        </ToolbarFormatButton>
        <Divider />
        <ToolbarFormatButton label="Undo" className={TARGET} onClick={host.undo}>
          <Undo2 {...ICON} />
        </ToolbarFormatButton>
        <ToolbarFormatButton label="Redo" className={TARGET} onClick={host.redo}>
          <Redo2 {...ICON} />
        </ToolbarFormatButton>
      </div>
      {'insert' in host.photo ? (
        <input
          ref={photoInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            if (files.length > 0 && 'insert' in host.photo) host.photo.insert(files);
          }}
        />
      ) : null}
      <ToolbarFormatButton label="Add a block" className="ml-1 h-11 w-11 flex-none !bg-[var(--coral-strong)] !text-[var(--color-button-primary-text)] shadow-sm" onClick={host.openBlockMenu}>
        <Plus className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
      </ToolbarFormatButton>
      <button
        type="button"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          host.blur();
          // The keyboard goes only with the DOM focus, which an editor's own blur can leave where it was.
          if (hasFocusIn(host) && document.activeElement instanceof HTMLElement) document.activeElement.blur();
        }}
        className="h-11 flex-none px-4 text-sm font-semibold text-[var(--coral-ink)]"
      >
        Done
      </button>
    </div>
  );
}
