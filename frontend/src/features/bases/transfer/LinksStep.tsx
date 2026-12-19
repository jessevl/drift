/**
 * @file LinksStep.tsx
 * @description The links step of a linked-bases import: each sheet with its rows and columns, and the relations found between them (by matching values or by a lookup formula), each with a checkbox to turn it off.
 * Used by: the import wizard.
 */
import type { LinkProposal } from './linked';
import type { ReadResult } from './session';

interface Props {
  sheets: { sheet: string; read: ReadResult }[];
  links: LinkProposal[];
  enabled: ReadonlySet<string>;
  onToggle: (id: string, on: boolean) => void;
}

export function LinksStep({ sheets, links, enabled, onToggle }: Props) {
  const header = (sheet: string, col: number) => sheets.find((s) => s.sheet === sheet)?.read.headers[col] ?? `Column ${col + 1}`;
  return (
    <div className="flex flex-col gap-3 text-[13px]" data-testid="import-links">
      <ul className="flex flex-col gap-0.5 text-[var(--ink-2)]">
        {sheets.map(({ sheet, read }) => (
          <li key={sheet}>
            <span className="font-medium text-[var(--ink)]">{sheet}</span>: {read.rows.toLocaleString()} rows, {read.headers.length} columns
          </li>
        ))}
      </ul>
      {links.length === 0 ? (
        <p className="text-[var(--ink-2)]">No links were found between these sheets; each becomes a base of its own.</p>
      ) : (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-xs font-medium text-[var(--ink-2)]">Links between the bases</legend>
          {links.map((link) => (
            <label key={link.id} className="flex items-start gap-1.5 text-[var(--ink)]">
              <input type="checkbox" className="mt-0.5 accent-[var(--coral)]" checked={enabled.has(link.id)} onChange={(e) => onToggle(link.id, e.target.checked)} />
              <span>
                {link.from}: “{header(link.from, link.col)}” links to {link.to} by “{header(link.to, link.keyCol)}”
                <span className="block text-xs text-[var(--ink-2)]">
                  {link.reason === 'formula' ? 'A lookup formula reads it' : `${Math.round(link.share * 100)}% of its values match`}
                  {link.lookups.length > 0 ? `; ${link.lookups.map((l) => `“${header(link.from, l.col)}”`).join(', ')} ${link.lookups.length === 1 ? 'becomes a lookup' : 'become lookups'}` : ''}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}
