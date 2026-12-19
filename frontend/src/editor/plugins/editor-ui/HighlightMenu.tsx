/**
 * @file HighlightMenu.tsx
 * @description The color menu of the page's floating toolbar: six highlighter favourites up front, "More" for all ten hues, a "Text color" row, and Remove. Highlights store the hue's translucent marker color (the text stays at full contrast); text colors store the hue's ink as a token reference so they follow the theme.
 * Used by: page-editor's format bar.
 */
import { useState } from 'react';
import { HUES, hueVar, type Hue, type HueName } from '@frameer/lib/hues';

/** The six hues offered up front. */
const FAVOURITES: readonly HueName[] = ['yellow', 'green', 'blue', 'pink', 'orange', 'purple'];

/** The mark values the editor stores for a highlight and for a text color. */
function highlightValue(hue: Hue): { backgroundColor: string } {
  return { backgroundColor: hue.light.mark };
}
function textColorValue(hue: Hue): { color: string } {
  return { color: hueVar(hue.name, 'ink') };
}

interface HighlightMenuProps {
  onHighlight: (value: { backgroundColor: string }) => void;
  onTextColor: (value: { color: string }) => void;
  onRemove: () => void;
}

/** Buttons must not take focus from the editor, or the selection the mark applies to is lost. */
const keepSelection = (event: React.MouseEvent) => event.preventDefault();

export function HighlightMenu({ onHighlight, onTextColor, onRemove }: HighlightMenuProps) {
  const [all, setAll] = useState(false);
  const [text, setText] = useState(false);
  const shown = all ? HUES : HUES.filter((hue) => FAVOURITES.includes(hue.name)).sort((a, b) => FAVOURITES.indexOf(a.name) - FAVOURITES.indexOf(b.name));

  return (
    <div role="group" aria-label="Highlight and text color" className="absolute left-full top-1/2 z-10 ml-2 flex -translate-y-1/2 flex-col gap-1.5 rounded-[var(--radius-tree)] bg-[var(--ink)] p-1.5 text-[var(--paper)] shadow-[var(--shadow-float)]">
      <div className="flex items-center gap-1.5">
        {shown.map((hue) => (
          <button
            key={hue.name}
            type="button"
            aria-label={text ? `Text ${hue.label}` : `Highlight ${hue.label}`}
            title={text ? `Text ${hue.label}` : `Highlight ${hue.label}`}
            onMouseDown={keepSelection}
            onClick={() => (text ? onTextColor(textColorValue(hue)) : onHighlight(highlightValue(hue)))}
            style={text ? { color: hueVar(hue.name, 'ink'), background: hueVar(hue.name, 'fill') } : { background: hueVar(hue.name, 'stroke') }}
            className="flex h-[22px] w-[22px] items-center justify-center rounded-full text-[11px] font-bold outline-none transition-transform duration-[var(--dur-quick)] hover:scale-110 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          >
            {text ? 'A' : null}
          </button>
        ))}
        <button
          type="button"
          aria-expanded={all}
          onMouseDown={keepSelection}
          onClick={() => setAll((open) => !open)}
          className="rounded-full px-1.5 text-[12px] font-semibold outline-none hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          {all ? 'Fewer' : 'More'}
        </button>
      </div>
      <div className="flex items-center gap-1 border-t border-white/20 pt-1">
        <button
          type="button"
          aria-pressed={text}
          onMouseDown={keepSelection}
          onClick={() => setText((on) => !on)}
          className="rounded-full px-2 py-0.5 text-[12px] font-semibold outline-none hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] aria-pressed:bg-white/20"
        >
          Text color
        </button>
        <button
          type="button"
          aria-label="Remove highlight"
          title="Remove highlight"
          onMouseDown={keepSelection}
          onClick={onRemove}
          className="ml-auto rounded-full px-2 py-0.5 text-[12px] font-semibold outline-none hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          Remove
        </button>
      </div>
    </div>
  );
}
