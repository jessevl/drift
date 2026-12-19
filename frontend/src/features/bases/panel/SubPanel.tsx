/**
 * @file SubPanel.tsx
 * @description The header row every page the base's side panel steps into shares (a field, a view's or a block's settings): a back arrow, the base's name, a chevron and what is open, with an optional icon. Their wide size and Esc are useSubPanel.
 * Used by: the field panel and the settings panel.
 */
import type { ReactNode } from 'react';
import { ArrowLeft, ChevronRight } from '@/items/icons/lucide';
import { FOCUS } from './fieldPanelStyles';

interface HeaderProps {
  /** Says where the arrow goes: "Back to the record" or "Back to the base". */
  backLabel: string;
  backTestId: string;
  onBack: () => void;
  /** The base's name, the first crumb. */
  crumb: string;
  icon?: ReactNode;
  title: string;
  titleTestId: string;
}

/** The back arrow and "Base › what is open". */
export function SubPanelHeader({ backLabel, backTestId, onBack, crumb, icon, title, titleTestId }: HeaderProps) {
  return (
    <div className="flex h-12 items-center gap-1.5 border-b border-[var(--line)] px-3 text-[13.5px]">
      <button type="button" aria-label={backLabel} data-testid={backTestId} onClick={onBack} className={`flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center rounded-[9px] border border-[var(--line-2)] text-[var(--ink-2)] hover:bg-[var(--hover)] ${FOCUS}`}>
        <ArrowLeft className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
      </button>
      <span className="min-w-0 max-w-[45%] flex-shrink truncate text-[var(--ink-2)]">{crumb}</span>
      <ChevronRight className="h-3.5 w-3.5 flex-shrink-0 text-[var(--ink-3)]" aria-hidden="true" />
      {icon}
      <h2 className="min-w-0 flex-1 truncate font-semibold text-[var(--ink)]" data-testid={titleTestId}>
        {title}
      </h2>
    </div>
  );
}
