/**
 * @file callout.tsx
 * @description The callout (`Callout` / `callout`, props `{ nodeType, theme }`): a tinted panel of text in one of Drift's five themes
 * (Default, Info, Success, Warning, Error, as editor/plugins/renderers LocalPluginUI), chosen with the "Callout theme" select in its
 * corner. The theme's colour is the panel's fill (Drift's design: no coloured edge). Enter on an empty callout and Backspace at its
 * start make it a paragraph; Tab moves it into a toggle above.
 * Used by: blocks/index.
 */
/* eslint-disable react-refresh/only-export-components -- a block type module exports its definition, which holds its views (hot reload falls back to a full reload) */
import type { SyntheticEvent } from 'react';
import { Transforms } from 'slate';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';
import { Select } from '@frameer/components/ui';
import type { ContentElement } from '../types';
import type { TextBlockDef, TextRenderProps } from './contract';
import { nestInToggle, paragraphWhenEmpty } from './behaviours';

const CALLOUT_THEMES = [
  { value: 'default', label: 'Default' },
  { value: 'info', label: 'Info' },
  { value: 'success', label: 'Success' },
  { value: 'warning', label: 'Warning' },
  { value: 'error', label: 'Error' },
] as const;

type CalloutTheme = (typeof CALLOUT_THEMES)[number]['value'];

/** The stored theme, or the default for anything else. */
function calloutTheme(value: unknown): CalloutTheme {
  return CALLOUT_THEMES.find((theme) => theme.value === value)?.value ?? 'default';
}

/** Keeps presses in the select from reaching the editor underneath (which would move the caret). */
const keepOut = (event: SyntheticEvent) => event.stopPropagation();

function CalloutView({ attributes, children, element }: TextRenderProps) {
  // Slate interop: Drift does not augment Slate's editor type (its types are read through guards, see types.ts), so the React editor is named here.
  const editor = useSlateStatic() as ReactEditor;
  const readOnly = useReadOnly();
  const theme = calloutTheme(element.props?.theme);
  const setTheme = (next: string) => {
    const path = ReactEditor.findPath(editor, element);
    Transforms.setNodes<ContentElement>(editor, { props: { ...element.props, theme: calloutTheme(next) } }, { at: path });
  };
  return (
    <div {...attributes} data-element-type={element.type} data-theme={theme} className="en-callout">
      {!readOnly && (
        <span contentEditable={false} className="en-callout-theme" onPointerDown={keepOut} onMouseDown={keepOut} onTouchStart={keepOut} onClick={keepOut}>
          <Select value={theme} onChange={setTheme} size="sm" variant="minimal" aria-label="Callout theme" className="rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1.5 py-0.5 text-xs text-[var(--ink-2)]">
            {CALLOUT_THEMES.map((option) => (
              <Select.Option key={option.value} value={option.value}>
                {option.label}
              </Select.Option>
            ))}
          </Select>
        </span>
      )}
      {children}
    </div>
  );
}

export const callout: TextBlockDef = {
  kind: 'text',
  type: 'Callout',
  element: 'callout',
  defaultProps: () => ({ nodeType: 'block', theme: 'default' }),
  Render: CalloutView,
  rewritable: true,
  keys: { enter: paragraphWhenEmpty, tab: nestInToggle },
  shortcuts: { words: ['<'] },
  slash: { title: 'Callout', description: 'Highlight important info', group: 'Blocks', icon: 'line:info', aliases: ['note', 'info', 'tip', 'alert'] },
};
