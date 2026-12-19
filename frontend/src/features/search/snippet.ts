/**
 * @file snippet.ts
 * @description Splits a server snippet into plain and highlighted pieces. The server escapes the text and wraps hits in `<mark>`, so the pieces are rebuilt as text (entities decoded) and never put in the page as HTML.
 * Based on planneer@a73f6b2:frontend/src/components/common/HighlightedText.tsx
 *
 * Used by: HighlightedText.
 */
export interface SnippetPart {
  text: string;
  hit: boolean;
}

const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#34;': '"', '&#39;': "'" };

function decode(text: string): string {
  return text.replace(/&(?:lt|gt|amp|quot|#34|#39);/g, (entity) => ENTITIES[entity] ?? entity);
}

/** The pieces of a snippet in order, empty ones dropped. */
export function parseSnippet(snippet: string): SnippetPart[] {
  const parts: SnippetPart[] = [];
  for (const [index, piece] of snippet.split(/<\/?mark>/).entries()) {
    if (piece !== '') parts.push({ text: decode(piece), hit: index % 2 === 1 });
  }
  return parts;
}

/** Marks every case-insensitive occurrence of the query's words in a plain text (a name the device matched itself). */
export function highlightWords(text: string, query: string): SnippetPart[] {
  const words = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (words.length === 0) return [{ text, hit: false }];
  // A capture group makes split keep the matches, which land on the odd indexes.
  return text
    .split(new RegExp(`(${words.join('|')})`, 'i'))
    .map((piece, index) => ({ text: piece, hit: index % 2 === 1 }))
    .filter((part) => part.text !== '');
}
