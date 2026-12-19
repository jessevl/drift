/**
 * @file SmartRailEntries.tsx
 * @description The smart folders whose placement is "on the rail": one round entry each with the lens glyph and a small live count (coral when the folder asks for attention). Real links, so they are keyboard reachable; the accessible name carries the count. Nothing renders when no folder is placed on the rail.
 * Used by: the rail.
 */
import { AppLink } from '@frameer/shell/AppLink';
import { RAIL_BUTTON } from '@frameer/shell/railStyles';
import { ItemGlyph } from '@/items/ItemGlyph';
import { itemHref } from '@/items/hrefs';
import { builtinHref } from './builtins';
import { useSmartPlaced } from './useSmartPlaced';

export function SmartRailEntries({ pathname }: { pathname: string }) {
  const placed = useSmartPlaced('rail');
  if (placed.length === 0) return null;
  return (
    <>
      <span aria-hidden="true" className="my-1 h-px w-[26px] flex-shrink-0 bg-[var(--line-2)]" />
      <nav aria-label="Smart folders" data-testid="rail-smart" className="flex flex-col items-center gap-1.5">
        {placed.map(({ entry, total, countLabel, style }) => {
          const href = entry.builtin ? builtinHref(entry.key) : itemHref(entry.key);
          const current = pathname === href;
          const label = countLabel === undefined ? entry.name : `${entry.name}, ${countLabel}`;
          return (
            <AppLink
              key={entry.key}
              href={href}
              aria-label={label}
              title={label}
              aria-current={current ? 'page' : undefined}
              data-testid="rail-smart-entry"
              className={`${RAIL_BUTTON} relative ${current ? 'bg-[var(--paper)] text-[var(--ink)] shadow-[var(--shadow-pill)]' : ''}`}
            >
              <ItemGlyph item={entry.item ?? { type: 'smart', name: entry.name }} size="sm" />
              {countLabel !== undefined && total !== undefined ? (
                <span
                  aria-hidden="true"
                  data-testid="rail-smart-count"
                  className={`absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums ${
                    style === 'attention' ? 'bg-[var(--coral)] text-[var(--color-button-primary-text)]' : 'border border-[var(--line-2)] bg-[var(--paper)] text-[var(--ink-2)]'
                  }`}
                >
                  {countLabel}
                </span>
              ) : null}
            </AppLink>
          );
        })}
      </nav>
    </>
  );
}
