/**
 * @file StyleGroup.tsx
 * @description `ColorBody`, the swatch grid with a custom hex field, for a color control (fill or stroke): the style bar's "More colors" panel and the phone's style sheet. A mixed selection shows no current swatch.
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/excalidraw/ExcalidrawToolbar.tsx (the property sub-bar)
 *
 * A change applies to the selection and to the next shape (`applyStyle`). Excalidraw colors in the palette keep their dark
 * look through its own filter, so the chips show the dark variant in dark mode.
 * Used by: StyleBar, MobileDock.
 */
import { useState, type FormEvent } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { applyStyle } from './editElements';
import { Chip } from './parts';
import type { Swatch } from './palette';
import type { ColorControl } from './styleControls';

const HEX = /^#[0-9a-f]{6}$/i;

/** The prefix of a chip's label: "Stroke color" gives "Stroke". */
const prefixOf = (label: string): string => label.replace(/ color$/, '');

export function ColorBody({ control, dark, api, close }: { control: ColorControl; dark: boolean; api: ExcalidrawImperativeAPI; close?: () => void }) {
  const [custom, setCustom] = useState('');
  const prefix = prefixOf(control.label);
  const pick = (value: string) => {
    applyStyle(api, control.apply(value));
    close?.();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = custom.startsWith('#') ? custom : `#${custom}`;
    if (HEX.test(value)) pick(value.toLowerCase());
  };
  return (
    <div className="flex flex-col gap-2">
      <div role="group" aria-label={control.label} className="flex flex-wrap items-center gap-2 px-1 py-1">
        {control.swatches.map((swatch: Swatch) => (
          <Chip key={swatch.value} shown={dark ? swatch.dark : swatch.value} label={`${prefix}: ${swatch.label}`} selected={!control.mixed && control.value === swatch.value} onClick={() => pick(swatch.value)} />
        ))}
      </div>
      <form onSubmit={submit} className="flex items-center gap-2 px-1">
        <label className="text-[12px] text-[var(--ink-2)]" htmlFor={`custom-${control.id}`}>
          Custom
        </label>
        <input
          id={`custom-${control.id}`}
          value={custom}
          onChange={(event) => setCustom(event.target.value)}
          placeholder="#RRGGBB"
          aria-label={`Custom ${control.label.toLowerCase()}`}
          maxLength={7}
          className="h-8 min-w-0 flex-1 rounded-[var(--radius-tree)] border border-[var(--line-2)] bg-[var(--paper)] px-2 text-[13px] text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
        />
      </form>
    </div>
  );
}
