/**
 * @file HighlightedText.tsx
 * @description Text with the search hits highlighted: from a server snippet (`<mark>` markers) or from a plain text and the typed query. Rendered as text nodes, never as HTML.
 * Ported from planneer@a73f6b2:frontend/src/components/common/HighlightedText.tsx
 *
 * The highlight is the yellow highlighter step of the hues; coral is reserved for actions and selection.
 * Used by: the command palette.
 */
import { hueVar } from '@frameer/lib/hues';
import { highlightWords, parseSnippet, type SnippetPart } from './snippet';

interface HighlightedTextProps {
  /** Server snippet (escaped, with `<mark>`), or a plain text together with `query`. */
  snippet?: string;
  text?: string;
  query?: string;
  className?: string;
}

export function HighlightedText({ snippet, text, query = '', className }: HighlightedTextProps) {
  const parts: SnippetPart[] = snippet !== undefined ? parseSnippet(snippet) : highlightWords(text ?? '', query);
  return (
    <span className={className}>
      {parts.map((part, index) =>
        part.hit ? (
          <mark key={index} style={{ background: hueVar('yellow', 'mark') }} className="rounded-[3px] px-px text-inherit">
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </span>
  );
}
