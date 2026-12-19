/**
 * @file Cell.tsx
 * @description How a cell looks when it is not being edited: text, numbers by their format, a check mark, option chips in the tag palette, stars (or hearts, or dots), a progress bar, a link, members as avatar and name, related rows as chips, and attachment names.
 * Used by: the grid, the expand panel, the mobile cards.
 */
import { Check, Circle, Heart, Star } from '@/items/icons/lucide';
import { TagBadge } from '@/items/ui/TagBadge';
import { calcError, cellText, optionsOf } from '@/items/bases/format';
import { useRelatedTitles } from '@/stores/relatedRowsStore';
import type { CellValue, FieldDef } from '@/items/bases/types';
import { LinkCellView } from './LinkCells';
import { MemberChips } from '../fields/MemberCells';
import { toHue } from '@frameer/lib/hues';

/** The related rows of a relation cell as chips with their titles. */
function RelationChips({ field, value }: { field: FieldDef; value: CellValue }) {
  const ids = Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  const target = typeof field.config.target === 'string' ? field.config.target : '';
  const titles = useRelatedTitles(target, ids);
  return (
    <span className="flex min-w-0 gap-1 overflow-hidden">
      {titles.map((title, i) => (
        <span key={ids[i]} className="inline-flex max-w-full items-center rounded-md border border-[var(--line-2)] bg-[var(--paper-2)] px-1.5 py-0.5 text-xs text-[var(--ink)]">
          <span className="truncate">{title}</span>
        </span>
      ))}
    </span>
  );
}

/** `kept` is the text a type conversion kept for a cell that did not fit: it shows muted, with the reason on hover. */
export function CellView({ field, value, kept }: { field: FieldDef; value: CellValue; kept?: string }) {
  if (value === undefined || value === null || value === '') {
    return kept ? (
      <span className="truncate italic text-[var(--ink-3)]" title={`Did not fit ${field.type}; kept as text: ${kept}`} data-testid="kept-text">
        {kept}
      </span>
    ) : null;
  }
  switch (field.type) {
    case 'relation':
      return <RelationChips field={field} value={value} />;
    case 'member':
    case 'createdBy':
    case 'lastEditedBy':
      return <MemberChips value={value} />;
    case 'formula':
    case 'lookup':
    case 'rollup': {
      const error = calcError(value);
      if (error !== null) return <span className="truncate text-[var(--color-danger-fg)]" title={error} data-testid="calc-error">#ERROR</span>;
      const text = cellText(field, value);
      return <span className={`truncate ${typeof value === 'number' ? 'ml-auto tabular-nums' : ''}`} title={text}>{text}</span>;
    }
    case 'checkbox':
      return value === true ? <Check className="h-4 w-4 text-[var(--coral)]" aria-label="Checked" /> : null;
    case 'select':
    case 'status': {
      const option = optionsOf(field).find((o) => o.id === value);
      return <TagBadge tag={option?.name ?? 'Unknown'} hue={toHue(option?.color) ?? undefined} />;
    }
    case 'multiSelect':
      return (
        <span className="flex min-w-0 gap-1 overflow-hidden">
          {(Array.isArray(value) ? value : []).map((id) => (
            <OptionBadge key={String(id)} field={field} id={String(id)} />
          ))}
        </span>
      );
    case 'rating': {
      const max = field.config.max ?? 5;
      const n = typeof value === 'number' ? value : 0;
      const Icon = field.config.icon === 'heart' ? Heart : field.config.icon === 'circle' ? Circle : Star;
      return (
        <span className="flex gap-0.5" role="img" aria-label={`${n} of ${max}`}>
          {Array.from({ length: max }, (_, i) => (
            <Icon key={i} className={`h-3.5 w-3.5 ${i < n ? 'fill-[var(--coral)] text-[var(--coral)]' : 'text-[var(--ink-3)]'}`} aria-hidden="true" />
          ))}
        </span>
      );
    }
    case 'progress': {
      const n = typeof value === 'number' ? Math.max(0, Math.min(100, value)) : 0;
      return (
        <span className="flex w-full items-center gap-2" role="img" aria-label={`${Math.round(n)}%`}>
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--paper-3)]">
            <span className="block h-full rounded-full bg-[var(--coral)]" style={{ width: `${n}%` }} />
          </span>
          <span className="text-xs text-[var(--ink-2)]">{Math.round(n)}%</span>
        </span>
      );
    }
    case 'url': {
      const text = String(value);
      return /^https?:\/\//i.test(text) ? (
        <a href={text} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className="truncate text-[var(--coral-ink)] underline">
          {text}
        </a>
      ) : (
        <span className="truncate">{text}</span>
      );
    }
    case 'page':
    case 'item':
      return <LinkCellView field={field} value={value} />;
    case 'number':
    case 'autoNumber':
      return <span className="ml-auto truncate tabular-nums">{cellText(field, value)}</span>;
    default: {
      const text = cellText(field, value);
      return <span className={`truncate ${field.type === 'attachment' ? 'text-[var(--ink-2)]' : ''}`}>{text}</span>;
    }
  }
}

/** One chosen option of a multi-select as a chip in its hue. */
function OptionBadge({ field, id }: { field: FieldDef; id: string }) {
  const option = optionsOf(field).find((o) => o.id === id);
  return <TagBadge tag={option?.name ?? 'Unknown'} hue={toHue(option?.color) ?? undefined} />;
}
