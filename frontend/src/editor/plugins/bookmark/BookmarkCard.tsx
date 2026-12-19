/**
 * @file BookmarkCard.tsx
 * @description The bookmark block's card: the bookmark's own glyph (no favicon: asking a third party for icons has no place in a self-hosted app, and the server has no metadata fetch yet), a title from the link's last path segment (else the site's name) and the host; a click opens the link in a new tab.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/bookmark/BookmarkRender.tsx
 * Used by: page-editor's bookmark block.
 */
import { useMemo } from 'react';
import { ExternalLink, Globe } from '@/items/icons/lucide';

// ============================================================================
// HELPERS
// ============================================================================

function getSiteNameFromUrl(url: string): string {
  try {
    const hostname = new URL(url).hostname;
    const parts = hostname.replace(/^www\./, '').split('.');
    if (parts.length >= 2) {
      const name = parts[0] ?? hostname;
      return name.charAt(0).toUpperCase() + name.slice(1);
    }
    return hostname;
  } catch {
    return '';
  }
}

function getTitleFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const pathParts = parsed.pathname.split('/').filter(Boolean);
    if (pathParts.length > 0) {
      const lastPart = pathParts[pathParts.length - 1] ?? '';
      const cleaned = lastPart
        .replace(/[-_]/g, ' ')
        .replace(/\.[a-z]+$/i, '')
        .trim();
      
      if (cleaned.length > 3) {
        return cleaned
          .split(' ')
          .map(word => word.charAt(0).toUpperCase() + word.slice(1))
          .join(' ');
      }
    }
    return getSiteNameFromUrl(url);
  } catch {
    return url;
  }
}

function getDisplayUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function BookmarkCard({ url }: { url: string }) {
  const displayData = useMemo(() => ({ title: getTitleFromUrl(url), displayUrl: getDisplayUrl(url) }), [url]);
  const handleOpenLink = () => window.open(url, '_blank', 'noopener,noreferrer');
  return (
    <div
      onClick={handleOpenLink}
      className="yoopta-plugin-card group relative flex items-center gap-2 px-2.5 py-1.5 rounded-md border border-[var(--color-border-default)] cursor-pointer transition-colors"
    >
      {/* The bookmark's glyph */}
      <div className="flex-shrink-0 w-6 h-6 rounded bg-[var(--color-surface-secondary)] flex items-center justify-center overflow-hidden">
        <Globe className="w-3.5 h-3.5 text-[var(--color-text-tertiary)]" />
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0 flex items-center gap-1.5">
        <span className="font-medium text-sm text-[var(--color-text-primary)] truncate">
          {displayData.title}
        </span>
        <span className="text-xs text-[var(--color-text-tertiary)]">•</span>
        <span className="text-xs text-[var(--color-text-tertiary)] truncate">
          {displayData.displayUrl}
        </span>
      </div>

      {/* External link icon */}
      <div className="flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
        <ExternalLink className="w-3.5 h-3.5 text-[var(--color-text-tertiary)]" />
      </div>
    </div>
  );
}
