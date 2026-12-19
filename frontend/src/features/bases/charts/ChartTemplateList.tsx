/**
 * @file ChartTemplateList.tsx
 * @description The list of chart templates that fit a base, one button each with a name and a one-line description. Picking one hands over its spec; the caller decides whether it replaces a chart or becomes a new block.
 * Used by: the chart view's templates menu and the dashboard's "Add chart" menu.
 */
import { useMemo } from 'react';
import type { BaseDoc } from '@/items/bases/types';
import { chartTemplates } from './chartTemplates';
import type { ChartSpec } from './chartSpec';

export function ChartTemplateList({ doc, onPick, blank }: { doc: BaseDoc; onPick: (spec: ChartSpec) => void; blank?: { label: string; onPick: () => void } }) {
  const templates = useMemo(() => chartTemplates(doc), [doc]);
  return (
    <ul className="flex max-h-[60vh] w-[min(340px,92vw)] flex-col gap-0.5 overflow-y-auto p-2" aria-label="Chart templates" data-testid="chart-templates">
      {blank ? (
        <li>
          <button type="button" onClick={blank.onPick} data-testid="chart-template-blank" className="flex w-full flex-col rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            <span className="text-[13px] font-medium text-[var(--ink)]">{blank.label}</span>
            <span className="text-xs text-[var(--ink-2)]">Start from the first field and set it up yourself</span>
          </button>
        </li>
      ) : null}
      {templates.map((t) => (
        <li key={t.id}>
          <button type="button" onClick={() => onPick(t.spec)} data-testid={`chart-template-${t.id}`} className="flex w-full flex-col rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            <span className="text-[13px] font-medium text-[var(--ink)]">{t.name}</span>
            <span className="text-xs text-[var(--ink-2)]">{t.description}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
