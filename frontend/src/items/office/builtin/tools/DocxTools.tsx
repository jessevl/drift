/**
 * @file DocxTools.tsx
 * @description The Word editor's tool row, on Drift's surfaces and bound to the editor's command store, in the design's order: undo and redo; paragraph style (each drawn in its own look), font (each in its own face) and size; bold, italic, underline, strikethrough, text colour and highlight, superscript and subscript; link, comment, picture, table (a size picker) and Insert; alignment, line and paragraph spacing, lists, indents and clear formatting. When the stage is narrow, the tools the wide row adds (scripts, picture, table, spacing, indents, clear formatting) leave first, into More tools, whose own entries follow: find and replace, zoom, the ruler (a switch), Outline (the side panel's page), page setup, text direction and print. The mode (Editing, Suggesting, Viewing) is the docked bar's dropdown (DocxModeMenu).
 * Loaded with the Word pane, never in the entry chunk.
 * Used by: DocxPane.
 */
import { useMemo } from 'react';
import type { DocxCommandState, DocxEditorRef } from '@betteroffice/docx-react';
import type { LineName } from '@frameer/icons/LineIcon';
import { CommentTool } from './CommentTool';
import { alignEntries, alignIcon, directionEntries, docxRun, insertEntries, scriptEntries, sizeEntries, spacingEntries, styleEntries, styleLabel, tablePickerEntry } from './docxEntries';
import { paletteEntry, zoomEntries } from './commonEntries';
import { FontPanel } from './FontPanel';
import { MOD, type MenuEntry } from './menuKit';
import { ColorTool, SizeStepper, ToolButton, ToolMenu, ToolPopover } from './parts';
import { isCurrent, separator, type ToolItem } from './toolItem';
import { ToolRow } from './ToolRow';
import { openComment } from './docxKeys';
import { useCommandState } from './useCommandState';
import { useNavigationStore } from '@/stores/navigationStore';
import { useOfficePanelStore } from '@/stores/officePanelStore';
import type { DocxStore, DocxCommand } from '../boContract';

type Store = DocxStore;
type State = { enabled: boolean; active?: boolean | 'mixed' } | null;

/** A command's state, re-read when it changes. */
function useDocx<K extends DocxCommand>(store: Store | null, id: K): DocxCommandState<K> | null {
  return useCommandState(store, (s) => s.getState(id), null);
}

/** A colour as `#RRGGBB` for the button's bar; theme colour names and Word highlight names are left to the editor. */
function hexOf(value: string | null | undefined): string | null {
  if (!value) return null;
  return /^[0-9a-f]{6}$/i.test(value) ? `#${value}` : null;
}

/** The first family of a CSS font stack ("Carlito", sans-serif → Carlito). */
const firstFamily = (stack: string | undefined) => stack?.split(',')[0]?.replace(/["']/g, '').trim() || null;

interface DocxToolsProps {
  store: Store | null;
  api: DocxEditorRef | null;
  refocus: () => void;
  /** More tools' Ruler: whether it shows, and its switch (DocxPane holds it). */
  ruler: boolean;
  onRuler: () => void;
}

/** Opens the side panel on the document's Outline (DocxSidePanel's page). */
function showOutline() {
  useNavigationStore.getState().setSidePanelOpen(true);
  useOfficePanelStore.getState().show('outline');
}

export function DocxTools({ store, api, refocus, ruler, onRuler }: DocxToolsProps) {
  const undo = useDocx(store, 'undo');
  const redo = useDocx(store, 'redo');
  const style = useDocx(store, 'paragraphStyle');
  const font = useDocx(store, 'fontFamily');
  const size = useDocx(store, 'fontSize');
  const bold = useDocx(store, 'bold');
  const italic = useDocx(store, 'italic');
  const underline = useDocx(store, 'underline');
  const strike = useDocx(store, 'strikethrough');
  const sup = useDocx(store, 'superscript');
  const sub = useDocx(store, 'subscript');
  const textColor = useDocx(store, 'textColor');
  const highlight = useDocx(store, 'highlightColor');
  const align = useDocx(store, 'alignment');
  const spacing = useDocx(store, 'lineSpacing');
  const paraSpacing = useDocx(store, 'paragraphSpacing');
  const bullets = useDocx(store, 'bulletList');
  const numbered = useDocx(store, 'numberedList');
  const link = useDocx(store, 'insertLink');
  const image = useDocx(store, 'insertImage');
  const table = useDocx(store, 'insertTable');
  const indent = useDocx(store, 'indent');
  const outdent = useDocx(store, 'outdent');
  const clear = useDocx(store, 'clearFormatting');
  const zoom = useDocx(store, 'zoom');
  const editable = bold?.enabled ?? false;

  const items = useMemo<ToolItem[]>(() => {
    const off = (state: State) => !(state?.enabled ?? false);
    const on = (state: State) => state?.active === true;
    const button = (id: DocxCommand, icon: LineName, label: string, state: State, keys?: string, pressable = false, drop?: number): ToolItem => ({
      id,
      drop,
      node: <ToolButton icon={icon} label={label} keys={keys} disabled={off(state)} pressed={pressable ? on(state) : undefined} onRun={() => void store?.execute(id as 'bold', null)} />,
      more: [{ id, label, line: icon, hint: keys, disabled: off(state), checked: pressable ? on(state) : undefined, onClick: () => void store?.execute(id as 'bold', null) }],
    });
    const currentStyle = style?.options?.find((option) => isCurrent(option.args, style.value));
    // Text that only inherits the document's defaults reports no font or size: its paragraph style's are the ones it shows.
    const shownSize = size?.value ?? currentStyle?.preview?.fontSize ?? null;
    const shownFont = font?.value ?? firstFamily(currentStyle?.preview?.fontFamily) ?? null;
    const sizeValues = (size?.options ?? []).map((option) => option.args.points);
    const stepSize = (direction: 'decrease' | 'increase') => {
      const now = shownSize ?? 11;
      const next = direction === 'increase' ? sizeValues.find((points) => points > now) : [...sizeValues].reverse().find((points) => points < now);
      if (next !== undefined) void store?.execute('fontSize', { points: next });
    };
    const pickText = (color: string) => void store?.execute('textColor', { color: { rgb: color.replace('#', '').toUpperCase() } });
    const pickHighlight = (color: string) => void store?.execute('highlightColor', { color: color.replace('#', '').toUpperCase() });
    const fonts = (font?.options ?? []).map((option) => ({ family: option.args.family, css: option.preview?.fontFamily, group: option.preview?.group }));
    const pickFont = (family: string) => void store?.execute('fontFamily', { family });
    const styles = () => styleEntries(store, style);
    const sizes = () => sizeEntries(store, size, shownSize);
    const scripts = () => scriptEntries(store, sup, sub);
    const inserts = () => insertEntries(store, { editable, onComment: openComment });
    const aligns = () => alignEntries(store, align);
    const spacings = () => spacingEntries(store, spacing, paraSpacing);
    const sub_ = (id: string, label: string, line: LineName, state: State, children: () => MenuEntry[]): MenuEntry[] => [{ id, label, line, disabled: off(state), children: children() }];
    return [
      button('undo', 'undo', 'Undo', undo, `${MOD} Z`),
      button('redo', 'redo', 'Redo', redo, `${MOD} Y`),
      separator('s1'),
      {
        id: 'style',
        node: <ToolMenu label="Paragraph style" text={styleLabel(currentStyle?.label ?? 'Normal')} width={128} disabled={off(style)} panelClass="w-[264px]" entries={styles} />,
        more: sub_('style', 'Paragraph style', 'heading', style, styles),
      },
      {
        id: 'font',
        node: (
          <ToolPopover label="Font" text={shownFont ?? 'Font'} width={98} disabled={off(font)} role="dialog" panelClass="w-[264px] max-h-[min(560px,70vh)] overflow-y-auto">
            {(close) => <FontPanel fonts={fonts} current={shownFont} onPick={pickFont} close={close} />}
          </ToolPopover>
        ),
        more: [{ id: 'font', label: 'Font', line: 'text', disabled: off(font), children: [{ id: 'font-panel', node: (close) => <FontPanel fonts={fonts} current={shownFont} onPick={pickFont} close={close} /> }] }],
      },
      { id: 'size', node: <SizeStepper value={shownSize} onStep={stepSize} sizes={sizes} disabled={off(size)} />, more: sub_('size', 'Font size', 'text', size, sizes) },
      separator('s2'),
      button('bold', 'bold', 'Bold', bold, `${MOD} B`, true),
      button('italic', 'italic', 'Italic', italic, `${MOD} I`, true),
      button('underline', 'underline', 'Underline', underline, `${MOD} U`, true),
      button('strikethrough', 'strike', 'Strikethrough', strike, `${MOD} ⇧ X`, true),
      {
        id: 'textcolor',
        node: (
          <ColorTool
            icon="textcolor"
            label="Text colour"
            color={hexOf(textColor?.value)}
            disabled={off(textColor)}
            onAuto={docxRun(store, 'textColor', { color: 'auto' })}
            onPick={pickText}
          />
        ),
        more: [paletteEntry('textcolor', 'Text colour', 'textcolor', hexOf(textColor?.value), pickText, { disabled: off(textColor), onAuto: docxRun(store, 'textColor', { color: 'auto' }) })],
      },
      {
        id: 'highlight',
        node: (
          <ColorTool
            icon="highlight"
            label="Highlight"
            color={hexOf(highlight?.value)}
            disabled={off(highlight)}
            noneLabel="No highlight"
            onNone={docxRun(store, 'highlightColor', { color: 'none' })}
            onPick={pickHighlight}
          />
        ),
        more: [paletteEntry('highlight', 'Highlight', 'highlight', hexOf(highlight?.value), pickHighlight, { disabled: off(highlight), noneLabel: 'No highlight', onNone: docxRun(store, 'highlightColor', { color: 'none' }) })],
      },
      { id: 'script', drop: 7, node: <ToolMenu label="Superscript and subscript" icon={on(sub) ? 'subscript' : 'superscript'} disabled={off(sup)} panelClass="w-[238px]" entries={scripts} />, more: scripts() },
      separator('s3'),
      button('insertLink', 'link', 'Link', link, `${MOD} K`),
      { id: 'comment', node: <CommentTool api={api} disabled={!editable} />, more: [{ id: 'comment', label: 'Comment', line: 'comment', hint: `${MOD} Alt M`, disabled: !editable, onClick: openComment }] },
      button('insertImage', 'cover', 'Picture', image, undefined, false, 6),
      { id: 'table', drop: 5, node: <ToolMenu label="Table" icon="table" disabled={off(table)} role="dialog" panelClass="w-[238px]" entries={() => [tablePickerEntry(store)]} />, more: [{ id: 'table', label: 'Table', line: 'table', disabled: off(table), children: [tablePickerEntry(store)] }] },
      { id: 'insert', node: <ToolMenu label="Insert" icon="plus" disabled={!editable} panelClass="w-[292px]" entries={inserts} />, more: sub_('insert', 'Insert', 'plus', { enabled: editable }, inserts) },
      separator('s4'),
      { id: 'align', node: <ToolMenu label="Align" icon={alignIcon(align?.value)} disabled={off(align)} panelClass="w-[238px]" entries={aligns} />, more: sub_('align', 'Align', alignIcon(align?.value), align, aligns) },
      { id: 'spacing', drop: 4, node: <ToolMenu label="Line and paragraph spacing" icon="linespacing" disabled={off(spacing)} panelClass="w-[292px]" entries={spacings} />, more: sub_('spacing', 'Line and paragraph spacing', 'linespacing', spacing, spacings) },
      button('bulletList', 'bullets', 'Bulleted list', bullets, `${MOD} ⇧ 8`, true),
      button('numberedList', 'numbered', 'Numbered list', numbered, `${MOD} ⇧ 7`, true),
      button('outdent', 'outdent', 'Decrease indent', outdent, `${MOD} [`, false, 3),
      button('indent', 'indent', 'Increase indent', indent, `${MOD} ]`, false, 2),
      button('clearFormatting', 'clearformat', 'Clear formatting', clear, `${MOD} \\`, false, 1),
    ];
  }, [store, api, undo, redo, style, font, size, bold, italic, underline, strike, sup, sub, textColor, highlight, align, spacing, paraSpacing, bullets, numbered, link, image, table, indent, outdent, clear, editable]);

  const more = useMemo<MenuEntry[]>(
    () => [
      { id: 'find', label: 'Find and replace', line: 'search', hint: `${MOD} F`, onClick: () => window.dispatchEvent(new Event('drift-docx-find')) },
      { id: 'zoom', label: 'Zoom', line: 'zoomin', children: zoomEntries(zoom?.value ?? 1, (scale) => typeof scale === 'number' && void store?.execute('zoom', { scale })) },
      { id: 'ruler', label: 'Ruler', line: 'ruler', checked: ruler, toggle: true, onClick: onRuler },
      { id: 'outline', label: 'Outline', line: 'toc', onClick: showOutline },
      { id: 'pagesetup', label: 'Page setup…', line: 'pagesetup', divider: true, disabled: !editable, onClick: docxRun(store, 'pageSetup', null) },
      { id: 'direction', label: 'Text direction', line: 'ltr', disabled: !editable, children: directionEntries(store, editable) },
      { id: 'print', label: 'Print or save as PDF', line: 'print', hint: `${MOD} P`, onClick: docxRun(store, 'print', null) },
    ],
    [store, zoom, editable, ruler, onRuler],
  );

  return <ToolRow label="Formatting" items={items} refocus={refocus} more={more} />;
}
