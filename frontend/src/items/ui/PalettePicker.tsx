/**
 * @file PalettePicker.tsx
 * @description A grid of the ten named hues with a "Clear color" button, for picking a cell, row or column tint. The value is the hue's name; the swatch shows its fill with its stroke as a ring, and follows the theme by itself.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/advanced-table/components/ColorPicker.tsx
 * Used by: the table plugin's menus and full-view toolbar.
 */
import { Check } from '@/items/icons/lucide';
import { HUES, hueVar, toHue } from '@frameer/lib/hues';

type Props = {
  selected: string | null;
  onSelect: (color: string | null) => void;
};

/** Buttons keep the editor's selection: a press must not move focus out of the table. */
const keepFocus = (e: React.MouseEvent) => {
  e.preventDefault();
  e.stopPropagation();
};

export function PalettePicker({ selected, onSelect }: Props) {
  const current = toHue(selected);
  return (
    <div className="w-[190px] p-2">
      <button
        type="button"
        onMouseDown={keepFocus}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onSelect(null);
        }}
        className="mb-2 flex w-full items-center rounded border border-transparent px-2 py-1.5 text-left text-xs text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-default)] hover:bg-[var(--color-surface-hover)]"
      >
        Clear color
      </button>
      <div role="group" aria-label="Color" className="grid grid-cols-5 gap-1.5">
        {HUES.map((hue) => (
          <button
            key={hue.name}
            type="button"
            title={hue.label}
            aria-label={hue.label}
            aria-pressed={current === hue.name}
            onMouseDown={keepFocus}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSelect(hue.name);
            }}
            style={{ backgroundColor: hueVar(hue.name, 'fill'), boxShadow: `inset 0 0 0 1.5px ${hueVar(hue.name, 'stroke')}${current === hue.name ? ', 0 0 0 2px var(--paper), 0 0 0 3.5px var(--ink)' : ''}` }}
            className="flex h-7 w-7 items-center justify-center rounded-full transition-transform hover:scale-110"
          >
            {current === hue.name && <Check className="h-3 w-3" style={{ color: hueVar(hue.name, 'ink') }} strokeWidth={3} aria-hidden="true" />}
          </button>
        ))}
      </div>
    </div>
  );
}
