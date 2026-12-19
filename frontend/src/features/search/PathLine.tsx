/**
 * @file PathLine.tsx
 * @description A result's folder path ("Clients / Van Dijk / Contracts") that gives the room it lacks from the middle: the first part and the last folder stay whole while they fit, the middle folders shrink to "…" first, and only then do the first and last parts cut their own ends. Reads left to right whatever the text, with the full path as the tooltip.
 * Used by: PaletteResults, the Recent and Starred lists, Trash.
 */

const SEPARATOR = ' / ';

export function PathLine({ path, className = '' }: { path: string; className?: string }) {
  const parts = path.split(SEPARATOR);
  const first = parts[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1] ?? '') : '';
  const middle = parts.slice(1, -1).join(SEPARATOR);
  // The middle gives way a thousand times faster than the ends, and keeps room for its "…".
  const sep = <span aria-hidden="true" className="flex-none whitespace-pre">{SEPARATOR}</span>;
  return (
    <span className={`flex min-w-0 items-baseline ${className}`} data-testid="row-path" title={path}>
      <span className="min-w-0 truncate" data-testid="row-path-first">
        {first}
      </span>
      {parts.length > 1 ? (
        <>
          {sep}
          {middle ? (
            <>
              <span className="min-w-[1.1em] truncate" style={{ flexShrink: 1000 }} data-testid="row-path-middle">
                {middle}
              </span>
              {sep}
            </>
          ) : null}
          <span className="min-w-0 truncate" data-testid="row-path-last">
            {last}
          </span>
        </>
      ) : null}
    </span>
  );
}
