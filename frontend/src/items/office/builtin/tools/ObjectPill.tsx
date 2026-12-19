/**
 * @file ObjectPill.tsx
 * @description The floating pill of an object's tools (a table, a picture, a link, a shape): Drift's selection pill surface (round, on paper, the float shadow) at the foot of the stage, shown while such an object is selected. Its buttons are the tool row's pieces in their pill style; a press keeps the focus in the document.
 * Used by: the Word pills (DocxPills) and the slide shape pill (PptxShapePill).
 */
import type { ReactNode } from 'react';
import { ToolRowContext } from './toolRowContext';

/** A rule between the pill's groups. */
export function PillRule() {
  return <span aria-hidden="true" className="mx-1 h-5 w-px flex-none bg-[var(--line-2)]" />;
}

export function ObjectPill({ label, refocus, testId, children }: { label: string; refocus: () => void; testId: string; children: ReactNode }) {
  return (
    <ToolRowContext.Provider value={{ refocus }}>
      <div
        role="toolbar"
        aria-label={label}
        data-testid={testId}
        className="absolute bottom-[18px] left-1/2 z-30 flex max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-0.5 overflow-x-auto rounded-full border border-[var(--line-2)] bg-[var(--paper)] p-1 shadow-[var(--shadow-float)] max-md:bottom-[calc(16px+var(--safe-area-bottom,0px))]"
      >
        {children}
      </div>
    </ToolRowContext.Provider>
  );
}
