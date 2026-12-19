/**
 * @file docxEntries.tsx
 * @description The Word editor's tool menus as menu entries, bound to its command store: paragraph styles drawn in their own look, sizes with a custom size, superscript and subscript, the Insert menu, alignment, line and paragraph spacing, and text direction. The tool row (DocxTools) and the More tools menu both draw them.
 * Used by: DocxTools.
 */
import type { CSSProperties } from 'react';
import type { DocxCommandArgs, DocxCommandState } from '@betteroffice/docx-react';
import type { LineName } from '@frameer/icons/LineIcon';
import { CustomNumberRow } from './menu';
import { MOD, type MenuEntry } from './menuKit';
import { TablePicker } from './TablePicker';
import { isCurrent } from './toolItem';
import type { DocxStore, DocxCommand } from '../boContract';

type Store = DocxStore | null;
type State<K extends DocxCommand> = DocxCommandState<K> | null;

export const docxRun =
  <K extends DocxCommand>(store: Store, id: K, args: DocxCommandArgs[K]) =>
  () =>
    void store?.execute(id, args);

/** Word calls its body style "Normal"; the menu says what it is. */
export const styleLabel = (label: string) => (label === 'Normal' ? 'Normal text' : label);

/** A paragraph style's look in the menu: its weight, slant and a size scaled from its points (Normal 14 px, Title 22 px). */
function styleLook(preview: NonNullable<DocxCommandState<'paragraphStyle'>['options']>[number]['preview']): CSSProperties {
  const points = preview?.fontSize ?? 11;
  const coloured = !!preview?.color && !/^(000000|auto)$/i.test(preview.color);
  return {
    fontSize: Math.round(Math.min(22, Math.max(13, 8.5 + points * 0.5)) * 2) / 2,
    fontWeight: preview?.bold ? 600 : 400,
    fontStyle: preview?.italic ? 'italic' : undefined,
    color: coloured ? 'var(--ink-2)' : undefined,
    lineHeight: 1.25,
  };
}

export function styleEntries(store: Store, state: State<'paragraphStyle'>): MenuEntry[] {
  return (state?.options ?? []).map((option, index) => ({
    id: `style-${index}`,
    label: styleLabel(option.label),
    labelStyle: styleLook(option.preview),
    checked: isCurrent(option.args, state?.value),
    disabled: !state?.enabled,
    onClick: docxRun(store, 'paragraphStyle', option.args),
  }));
}

export function sizeEntries(store: Store, state: State<'fontSize'>, shown: number | null): MenuEntry[] {
  return [
    ...(state?.options ?? []).map((option, index) => ({
      id: `size-${index}`,
      label: option.label,
      checked: option.args.points === shown,
      disabled: !state?.enabled,
      onClick: docxRun(store, 'fontSize', option.args),
    })),
    {
      id: 'size-custom',
      divider: true,
      node: (close: () => void) => (
        <CustomNumberRow label="Custom size…" field="Font size in points" unit="pt" initial={shown === null ? '' : String(shown)} min={1} max={1638} onApply={(points) => void store?.execute('fontSize', { points })} close={close} />
      ),
    },
  ];
}

export function scriptEntries(store: Store, sup: State<'superscript'>, sub: State<'subscript'>): MenuEntry[] {
  return [
    { id: 'superscript', label: 'Superscript', line: 'superscript', hint: `${MOD} .`, checked: sup?.active === true, disabled: !sup?.enabled, onClick: docxRun(store, 'superscript', null) },
    { id: 'subscript', label: 'Subscript', line: 'subscript', hint: `${MOD} ,`, checked: sub?.active === true, disabled: !sub?.enabled, onClick: docxRun(store, 'subscript', null) },
  ];
}

/** The table size picker as a menu block. */
export const tablePickerEntry = (store: Store): MenuEntry => ({
  id: 'table-picker',
  node: (close) => (
    <TablePicker
      onPick={(rows, columns) => {
        void store?.execute('insertTable', { rows, columns });
        close();
      }}
    />
  ),
});

/** Whether the editor says it cannot run this command in any state (not merely disabled here). */
function unsupported(store: Store, id: 'insertTOC'): boolean {
  return store?.getState(id)?.disabledReason?.code === 'unsupported-command';
}

export function insertEntries(store: Store, opts: { editable: boolean; onComment: () => void }): MenuEntry[] {
  const off = !opts.editable;
  return [
    { id: 'picture', label: 'Picture', line: 'cover', disabled: off, onClick: docxRun(store, 'insertImage', null) },
    { id: 'table', label: 'Table', line: 'table', disabled: off, children: [tablePickerEntry(store)] },
    { id: 'link', label: 'Link', line: 'link', hint: `${MOD} K`, disabled: off, onClick: docxRun(store, 'insertLink', null) },
    { id: 'comment', label: 'Comment', line: 'comment', hint: `${MOD} Alt M`, disabled: off, onClick: opts.onComment },
    { id: 'pagebreak', label: 'Page break', line: 'pagebreak', hint: `${MOD} ↵`, divider: true, disabled: off, onClick: docxRun(store, 'insertPageBreak', null) },
    { id: 'sectionnext', label: 'Section break, next page', line: 'sectionbreak', disabled: off, onClick: docxRun(store, 'insertSectionBreakNextPage', null) },
    { id: 'sectioncont', label: 'Section break, continuous', line: 'sectionbreak', disabled: off, onClick: docxRun(store, 'insertSectionBreakContinuous', null) },
    // BetterOffice 0.6.1 reports Table of contents as unsupported: no dead entry; it shows once an upgrade supports it.
    ...(unsupported(store, 'insertTOC') ? [] : [{ id: 'toc', label: 'Table of contents', line: 'toc', divider: true, disabled: off, onClick: docxRun(store, 'insertTOC', null) } satisfies MenuEntry]),
    { id: 'watermark', label: 'Watermark…', line: 'watermark', divider: true, disabled: off, onClick: docxRun(store, 'watermark', null) },
  ];
}

const ALIGN: ReadonlyArray<{ value: DocxCommandArgs['alignment']['value']; label: string; icon: LineName; key: string }> = [
  { value: 'left', label: 'Left', icon: 'alignleft', key: 'L' },
  { value: 'center', label: 'Centre', icon: 'aligncenter', key: 'E' },
  { value: 'right', label: 'Right', icon: 'alignright', key: 'R' },
  { value: 'both', label: 'Justify', icon: 'justify', key: 'J' },
];

export const alignIcon = (value: string | null | undefined): LineName => ALIGN.find((entry) => entry.value === value)?.icon ?? 'alignleft';

export function alignEntries(store: Store, state: State<'alignment'>): MenuEntry[] {
  return ALIGN.map((entry) => ({
    id: `align-${entry.value}`,
    label: entry.label,
    line: entry.icon,
    hint: `${MOD} ${entry.key}`,
    checked: (state?.value ?? 'left') === entry.value,
    disabled: !state?.enabled,
    onClick: docxRun(store, 'alignment', { value: entry.value }),
  }));
}

/** Twips: what Word adds before or takes after a paragraph (12 pt, 8 pt). */
const SPACE_BEFORE = 240;

export function spacingEntries(store: Store, line: State<'lineSpacing'>, para: State<'paragraphSpacing'>): MenuEntry[] {
  const options = line?.options ?? [];
  const before = para?.value?.before ?? 0;
  const after = para?.value?.after ?? 0;
  return [
    ...options.map((option, index) => ({
      id: `line-${index}`,
      label: option.label,
      checked: option.args.value === line?.value,
      disabled: !line?.enabled,
      onClick: docxRun(store, 'lineSpacing', option.args),
    })),
    before > 0
      ? { id: 'space-before', label: 'Remove space before paragraph', divider: true, disabled: !para?.enabled, onClick: docxRun(store, 'paragraphSpacing', { before: 0 }) }
      : { id: 'space-before', label: 'Add space before paragraph', divider: true, disabled: !para?.enabled, onClick: docxRun(store, 'paragraphSpacing', { before: SPACE_BEFORE }) },
    after > 0
      ? { id: 'space-after', label: 'Remove space after paragraph', disabled: !para?.enabled, onClick: docxRun(store, 'paragraphSpacing', { after: 0 }) }
      : { id: 'space-after', label: 'Add space after paragraph', disabled: !para?.enabled, onClick: docxRun(store, 'paragraphSpacing', { after: 160 }) },
    { id: 'spacing-options', label: 'Line spacing options…', divider: true, disabled: !para?.enabled, onClick: docxRun(store, 'paragraphSpacingDialog', null) },
  ];
}

export function directionEntries(store: Store, editable: boolean): MenuEntry[] {
  return [
    { id: 'ltr', label: 'Left to right', line: 'ltr', disabled: !editable, onClick: docxRun(store, 'setLtr', null) },
    { id: 'rtl', label: 'Right to left', line: 'rtl', disabled: !editable, onClick: docxRun(store, 'setRtl', null) },
  ];
}
