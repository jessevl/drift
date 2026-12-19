/**
 * @file TagBadge.tsx
 * @description A tag as a small pill, with an optional remove button. Its color comes from a hash of the name (tagColor.ts), never coral, which marks actions and selection only.
 * Ported from planneer@a73f6b2:frontend/src/components/ui/TagBadge.tsx
 *
 * Colors are automatic and fixed: there are no manual tag colors or context keys.
 * Used by: the table's tags column, tiles and cards, the tag pickers, the filter menu (TagDot), the board.
 */
import { X } from '@/items/icons/lucide';
import { hueChipStyle, hueVar, type HueName } from '@frameer/lib/hues';
import { tagColors, tagHue } from '@/items/tagColor';

interface TagBadgeProps {
  tag: string;
  /** Shows a remove button inside the pill. */
  onRemove?: () => void;
  /** A hue chosen by the owner (a base option); without it the name picks one. */
  hue?: HueName;
  className?: string;
}

export function TagBadge({ tag, onRemove, hue, className = '' }: TagBadgeProps) {
  return (
    <span style={hue ? hueChipStyle(hue) : tagColors(tag)} className={`inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${className}`}>
      <span className="truncate">{tag}</span>
      {onRemove ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
          aria-label={`Remove tag ${tag}`}
          className="flex h-3.5 w-3.5 items-center justify-center rounded-full hover:bg-black/10 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none dark:hover:bg-white/15"
        >
          <X className="h-3 w-3" strokeWidth={1.8} aria-hidden="true" />
        </button>
      ) : null}
    </span>
  );
}

/** A small dot in a tag's color, for menus that show the tag name as plain text. */
export function TagDot({ tag }: { tag: string }) {
  return <span aria-hidden="true" className="inline-block h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ background: hueVar(tagHue(tag), 'stroke') }} />;
}
