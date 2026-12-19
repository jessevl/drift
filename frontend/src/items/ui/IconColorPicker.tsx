/**
 * @file IconColorPicker.tsx
 * @description The one picker for an item's icon and color: a search field and a grid of icons (for a single item; the popover is a fixed 400 x 468 clamped to the viewport and the grid scrolls inside it), then the ten named hues, and a footer with Reset to the type's outline glyph. For several items only the color row is offered. A color is stored as a hue name; older hex values show as the nearest hue.
 * Ported from planneer@a73f6b2:frontend/src/components/common/IconColorPicker.tsx
 *
 * The swatches come from Frameer's `ColorPicker` (named options), the icons from its `IconPicker` (Lucide), which writes the item's one `icon` field. Emoji are not offered; an emoji set earlier still shows on the glyph.
 * Used by: the color overlay (ItemOverlays), opened from the icon button of an item's header, the tree and the menus.
 */
import { ColorPicker, IconPicker } from '@frameer/components';
import { isLucideName } from '../glyphKinds';
import { HUE_OPTIONS, strokeOf, toHue } from '@frameer/lib/hues';

interface IconColorPickerProps {
  icon: string;
  color: string;
  /** The icon picker is offered for one item only. */
  showIcon: boolean;
  onColor: (color: string) => void;
  onIcon: (icon: string) => void;
}

export function IconColorPicker({ icon, color, showIcon, onColor, onIcon }: IconColorPickerProps) {
  const hue = toHue(color) ?? '';
  const isDefault = icon === '' && color === '';
  return (
    // With icons the popover is a fixed 400 x 468, clamped to the viewport: the grid takes what is left and scrolls inside (rows packed at the top, not stretched over a short category), the hues and Reset stay pinned at the bottom.
    <div className={`flex flex-col gap-3 p-2 ${showIcon ? 'h-[min(468px,calc(100vh-32px))] w-[min(400px,calc(100vw-32px))]' : 'w-[260px]'}`}>
      {showIcon ? (
        <IconPicker
          selectedIcon={icon && isLucideName(icon) ? icon : null}
          onChange={(name) => onIcon(name ?? '')}
          allowClear
          previewColor={strokeOf(color)}
          columns={9}
          roomy
          className="min-h-0 flex-1 [&>.grid]:max-h-none [&>.grid]:min-h-0 [&>.grid]:flex-1 [&>.grid]:content-start"
          searchPlaceholder="Search icons"
        />
      ) : null}
      <div className="flex flex-shrink-0 flex-col gap-2">
        <p className="px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Color</p>
        <ColorPicker options={HUE_OPTIONS} selectedColor={hue} onChange={onColor} className="gap-1.5 px-1" />
      </div>
      <div className="flex flex-shrink-0 items-center justify-between gap-2 border-t border-[var(--line)] px-1 pt-2.5">
        <span className="text-[12.5px] text-[var(--ink-2)]">{showIcon ? 'Default: the type’s outline glyph' : 'No color: the type’s own'}</span>
        <button
          type="button"
          onClick={() => {
            onColor('');
            if (showIcon) onIcon('');
          }}
          disabled={isDefault || (!showIcon && color === '')}
          className="h-8 rounded-full border border-[var(--line-2)] px-3 text-[12.5px] font-semibold text-[var(--ink)] hover:bg-[var(--hover)] disabled:opacity-45 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
        >
          Reset
        </button>
      </div>
    </div>
  );
}
